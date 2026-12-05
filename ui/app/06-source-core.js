    // ---------- 信源页：状态、线索流、详情 ----------
    // 这里是信源面板的共享底座：一份状态、一次加载、一张卡片、一个详情面板。
    // 台账（06-source-ledger.js）、列表与站点卡片（06-source-views.js）、
    // 站点内嵌浏览器（同 views）、全局绑定（10-wire.js）都靠这里的函数。
    // 十个分片共享一个闭包，函数声明全部提升，所以文件顺序不决定调用顺序。

    // ---------- 信源页 ----------
    var srcView = "all";
    var srcDays = 7;
    var srcData = null;
    var srcItems = [];
    var srcTopics = [];
    var srcSites = [];
    var srcStatus = {};
    var srcSources = [];
    var srcInspect = [];
    var srcSelected = null;
    var srcSite = null;
    var srcSitePage = null;
    var srcShowChecks = false;
    var currentMode = "work";

    function stateStyle(state) {
        switch (state) {
            case "官方更新": return { label: "可写", bar: "#2E8B6F", ink: "#19664F", cap: "打开原文" };
            case "官方资料": return { label: "资料", bar: "#9A8F70", ink: "#6B6150", cap: "打开原文" };
            case "补证待核": case "手动补录": return { label: "待核", bar: "#C9832B", ink: "#8A5A12", cap: "查看补证链接" };
            case "待核线索": return { label: "待核", bar: "#C9832B", ink: "#8A5A12", cap: "查看官方微博" };
            case "读取失败": case "正文读取失败": return { label: "异常", bar: "#C0483C", ink: "#A03A2F", cap: "查看补证链接" };
            case "建立基线": return { label: "基线", bar: "#7C8B86", ink: "#54645F", cap: "查看补证链接" };
            case "官方入口": return { label: "官方入口", bar: "#2E8B6F", ink: "#19664F", cap: "打开官方入口" };
            case "入口待核": return { label: "入口待核", bar: "#C9832B", ink: "#8A5A12", cap: "查看补证链接" };
            case "已过期": return { label: "已过期", bar: "#8C918C", ink: "#6E6E6E", cap: "打开原文" };
            case "未见更新": return { label: "未见更新", bar: "#AEBAB5", ink: "#54645F", cap: "打开入口" };
            default: return { label: state || "", bar: "#AEBAB5", ink: "#54645F", cap: "查看补证链接" };
        }
    }

    function setMode(mode) {
        var isSrc = mode === "source";
        var isWx = mode === "wx";
        var isHj = mode === "collections";
        currentMode = isWx ? "wx" : (isSrc ? "source" : (isHj ? "collections" : "work"));
        $("main").className = isWx ? "main is-wx"
            : (isSrc ? "main is-source"
                : (isHj ? "main is-hj" : "main" + ($("notesPane").hidden ? "" : " with-notes")));
        $("rail").hidden = isSrc || isWx || isHj;
        $("stage").hidden = isSrc || isWx || isHj;
        $("sourcePage").hidden = !isSrc;
        $("wxPage").hidden = !isWx;
        $("hjPage").hidden = !isHj;
        if (!isSrc) { closeSitePane(); }
        // 顶栏分两组：左边「页签｜收藏文章｜标题」三个视图固定不动；
        // 右边「手机端/电脑端 + 保存/素材库/复制…」是工作台专属，公众号平台下整组收起。
        // 右边这组排在末尾且靠右，收起不会推动左边的元素。
        $("deviceSwitch").style.display = (isWx || isHj) ? "none" : "";
        $("workActions").style.display = (isWx || isHj) ? "none" : "";
        $("btnFavOpen").hidden = false;
        $("tabSource").className = "mode-tab" + (isSrc ? " is-on" : "");
        $("tabSource").setAttribute("aria-selected", isSrc ? "true" : "false");
        $("tabWork").className = "mode-tab" + (!isSrc && !isWx && !isHj ? " is-on" : "");
        $("tabWork").setAttribute("aria-selected", !isSrc && !isWx && !isHj ? "true" : "false");
        $("tabWx").className = "mode-tab" + (isWx ? " is-on" : "");
        $("tabWx").setAttribute("aria-selected", isWx ? "true" : "false");
        $("tabHj").className = "mode-tab" + (isHj ? " is-on" : "");
        $("tabHj").setAttribute("aria-selected", isHj ? "true" : "false");
        if (isWx) {
            closeNotesPane();
            closeFavorites();
            closeLibrary();
            closePubPane();
            enterWx();
        } else {
            leaveWx();
        }
        if (isSrc) {
            closeNotesPane();
            closeFavorites();
            closeLibrary();
            closePubPane();
            loadSourceData();
        } else if (isHj) {
            closeNotesPane();
            closeFavorites();
            closeLibrary();
            closePubPane();
            hjLoad();
        } else if (!isWx) {
            setStatus("就绪");
        }
    }

    function normItem(it, kind) {
        return {
            kind: kind,
            title: it.title || (it.column ? (it.publisher + " · " + it.column) : (it.publisher || "(无标题)")),
            publisher: it.publisher || "",
            state: it.state || "",
            published: it.published || "",
            date: it.date || "",
            url: it.url || it.listUrl || "",
            note: it.note || it.summary || it.detail || "",
            excerpt: it.excerpt || "",
            expires: it.expires || "",
            deadlineVersion: it.deadlineVersion || 0,
            deadlines: Array.isArray(it.deadlines) ? it.deadlines : [],
            deadlineReview: !!it.deadlineReview,
            isLead: !!it.isLead,
            column: it.column || "",
            columnKey: it.columnKey || "",
            columnWhy: it.columnWhy || "",
            checkedAt: it.checkedAt || "",
            channels: it.channels || null,
            site: it.site || null,
            key: it.key || it.url || it.listUrl || (kind + "|" + (it.title || ""))
        };
    }

    function dedupe(items) {
        var map = {};
        var out = [];
        items.forEach(function (it) {
            var key = it.url || it.key || it.title;
            var old = map[key];
            if (!old) { map[key] = it; out.push(it); return; }
            if (!old.published && it.published) { old.published = it.published; }
            if (!old.note && it.note) { old.note = it.note; }
            if (!old.publisher && it.publisher) { old.publisher = it.publisher; }
            if (it.deadlineVersion > old.deadlineVersion) {
                old.deadlineVersion = it.deadlineVersion;
                old.expires = it.expires;
                old.deadlines = it.deadlines;
                old.deadlineReview = it.deadlineReview;
            } else if (!old.deadlineVersion && !old.expires && it.expires) { old.expires = it.expires; }
            if (stateStyle(old.state).label !== "可写" && stateStyle(it.state).label === "可写") { old.state = it.state; }
        });
        return out;
    }

    function loadSourceData() {
        var days = parseInt($("srcRange").value, 10) || 7;
        srcDays = days;
        hostCall("sourceRange", { days: days }, 20000).then(function (res) {
            srcData = res || {};
            if (srcData.columns && srcData.columns.length) { srcColumns = srcData.columns; renderColumnNav(); }
            if (srcData.columnsError && !srcColumnsError) { srcColumnsError = srcData.columnsError; }
            srcInspect = (srcData.inspect || []).filter(function (it) { return it; });
            srcSources = (srcData.sources || []).filter(function (it) { return it && it.name; });
            srcStatus = {};
            (srcData.siteStatus || []).forEach(function (st) { if (st && st.profile) { srcStatus[st.profile] = st; } });
            srcTopics = (srcData.topics || []).filter(function (it) { return it; }).map(function (it) { return normItem(it, "topic"); });
            var items = [];
            (srcData.subscribe || []).forEach(function (it) { if (it) { items.push(normItem(it, "sub")); } });
            (srcData.extra || []).forEach(function (it) { if (it) { items.push(normItem(it, "extra")); } });
            srcItems = dedupe(items);
            fillPublishers();
            renderFeed();
            loadSourceSites();
        }).catch(function (e) {
            $("srcFeed").innerHTML = '<p class="src-empty">读取失败：' + esc(e.message) + '</p>';
        });
    }

    function fillPublishers() {
        var sel = $("srcPublisher");
        var keep = sel.value;
        sel.innerHTML = '<option value="">全部发布者</option>';
        var seen = {};
        srcSources.forEach(function (s) {
            if (seen[s.name]) { return; }
            seen[s.name] = 1;
            var op = document.createElement("option");
            op.value = s.name;
            op.textContent = s.name;
            sel.appendChild(op);
        });
        sel.value = seen[keep] ? keep : "";
    }

    function loadSourceSites() {
        hostCall("sourceSites").then(function (list) {
            srcSites = (list || []).filter(function (s) { return s && s.name; });
            if (srcView === "sites") { renderFeed(); }
        }).catch(function () { });
    }

    function clearMetrics() {
        ["mWrite", "mPending", "mMaterial", "mPatrol"].forEach(function (id) {
            var el = $(id);
            el.textContent = "";
            el.style.color = "#54645F";
        });
    }

    function addLabel(text, section) {
        var el = document.createElement("div");
        el.className = "src-label" + (section ? " section" : "");
        el.textContent = text;
        $("srcFeed").appendChild(el);
    }

    function renderFeed() {
        var feed = $("srcFeed");
        if (!feed) { return; }
        feed.innerHTML = "";
        var isAll = srcView === "all";
        var isSites = srcView === "sites";
        $("srcRange").style.display = isAll ? "" : "none";
        $("srcQuick").style.display = isAll ? "" : "none";
        $("srcPublisher").style.display = isAll ? "" : "none";
        $("btnSrcExtra").style.display = isAll ? "" : "none";
        $("btnSrcCheck").style.display = isSites ? "" : "none";
        var btns = document.querySelector("#sourcePage .src-btns");
        if (btns) { btns.style.flexBasis = isAll ? "100%" : "auto"; }
        ["mWrite", "mPending", "mMaterial", "mPatrol"].forEach(function (id) {
            $(id).style.display = isAll ? "" : "none";
        });
        if (srcView === "all") { renderSource(); }
        else if (srcView === "topics") { renderTopics(); }
        else if (srcView === "manage") { renderManage(); }
        else if (srcView === "sites") { renderSites(); }
        else if (srcView === "ledger") { renderLedger(); }
        else if (srcView === "columns") { renderColumns(); }
    }


    function makeCard(it, compact, track) {
        var style = stateStyle(it.state);
        var card = document.createElement("div");
        card.className = "src-card" + (compact ? " is-compact" : "");
        card.style.setProperty("--bar", style.bar);
        card.setAttribute("role", "button");
        card.setAttribute("aria-label", "查看 " + it.title);
        var title = document.createElement("div");
        title.className = "src-card-title";
        title.textContent = it.title;
        card.appendChild(title);
        var stateLabel = it.stateLabel || style.label;
        var colName = it.columnKey ? columnName(it.columnKey) : "";
        var metaText = [it.publisher, colName, stateLabel, it.published || it.checkedAt].filter(function (v) { return v; }).join("  ·  ");
        if (!it.published && !it.checkedAt && it.date && it.date !== today()) { metaText += (metaText ? "  ·  " : "") + "收录 " + it.date.slice(5); }
        if (confirmedExpiry(it)) { metaText += (metaText ? "  ·  " : "") + "有效期至 " + it.expires.slice(5); }
        else if (it.deadlineReview || (!it.deadlineVersion && it.expires)) { metaText += (metaText ? "  ·  " : "") + "时限待核"; }
        if (metaText) {
            var meta = document.createElement("div");
            meta.className = "src-card-meta";
            meta.style.color = style.ink;
            meta.textContent = metaText;
            card.appendChild(meta);
        }
        if (!compact && it.note) {
            var note = document.createElement("div");
            note.className = "src-card-note";
            note.textContent = String(it.note).replace(/\s+/g, " ");
            card.appendChild(note);
        }
        card.addEventListener("click", function () {
            if (it.kind === "site" && it.site) { selectItem(it, card); openSitePane(it.site); }
            else { selectItem(it, card); }
        });
        $("srcFeed").appendChild(card);
    }

    function resetSelection() {
        Array.prototype.forEach.call($("srcFeed").children, function (el) {
            if (el.className && el.className.indexOf("src-card") === 0) { el.className = el.className.replace(" is-on", ""); }
        });
    }

    function showDetailEmpty() {
        srcSelected = null;
        srcSite = null;
        srcSitePage = null;
        resetSelection();
        $("dStatus").textContent = "";
        $("dStatus").style.color = "#19664F";
        $("dTitle").textContent = "选一条消息";
        $("dDates").textContent = "";
        $("dActions").hidden = true;
        $("dToDraft").hidden = true;
        $("dText").textContent = "查看发布者、原文和需要补证的地方。";
        $("dPick").hidden = true;
        $("dEvidence").hidden = true;
        $("dSite").hidden = true;
    }

    function selectItem(it, card) {
        srcSelected = it;
        srcSite = null;
        srcSitePage = null;
        resetSelection();
        if (card) { card.className = "src-card is-on"; }
        var style = stateStyle(it.state);
        $("dStatus").textContent = it.stateLabel || it.state || style.label;
        $("dStatus").style.color = style.ink;
        $("dTitle").textContent = it.title || "";
        var pubLabel = it.published ? "发布 " + it.published : (it.date ? "发布日期待核" : "");
        $("dDates").textContent = [it.publisher, pubLabel, it.date ? "收录 " + it.date : "", it.checkedAt ? "巡检 " + it.checkedAt : ""]
            .filter(function (v) { return v; }).join("  ·  ");
        var body = [];
        if (it.note) { body.push(it.note); }
        if (it.excerpt) { body.push("补充原文\n" + it.excerpt); }
        if (it.deadlines && it.deadlines.length) {
            body.push("原文时限\n" + it.deadlines.map(function (item) {
                return "· " + item.kind + " " + item.date + "（" + item.evidence + "）";
            }).join("\n"));
        }
        if (it.deadlineReview || (!it.deadlineVersion && it.expires)) {
            body.push("时限待核，请按原文确认各环节的截止时间。");
        }
        if (it.channels && it.channels.length) {
            var lines = it.channels.map(function (ch) {
                if (!ch) { return ""; }
                var mode = ch.mode === "manual" ? "人工" : "可采";
                return "· " + (ch.name || "") + "（" + mode + "）" + (ch.url || "暂无公开链接");
            }).filter(function (v) { return v; });
            if (lines.length) { body.push("渠道\n" + lines.join("\n")); }
        }
        if (it.url) { body.push("原文链接：" + it.url); }
        $("dText").textContent = body.join("\n\n");
        var dOpen = $("dOpen");
        dOpen.textContent = style.cap;
        dOpen.hidden = !it.url;
        $("dActions").hidden = false;
        $("dShot").hidden = true;
        updatePickButton();
    }

    function canPick(it) {
        if (!it) { return false; }
        if (it.kind === "topic") { return true; }
        return ["官方更新", "官方资料", "补证待核", "待核线索", "手动补录", "入口待核"].indexOf(it.state) >= 0 || !!it.isLead;
    }

    function isPicked(it) {
        if (!it) { return false; }
        var hit = false;
        srcTopics.forEach(function (t) {
            if (it.key && t.key === it.key) { hit = true; }
            else if (it.url && t.url === it.url) { hit = true; }
        });
        return hit;
    }

    function entryOf(it) {
        return {
            kind: it.kind, key: it.key || "", title: it.title || "", publisher: it.publisher || "",
            state: it.state || "", published: it.published || "", date: it.date || "",
            url: it.url || "", note: it.note || "", excerpt: it.excerpt || "",
            expires: it.expires || "", deadlineVersion: it.deadlineVersion, deadlines: it.deadlines,
            deadlineReview: it.deadlineReview, isLead: !!it.isLead, column: it.column || ""
        };
    }

    function updatePickButton() {
        var it = srcSelected;
        var pick = $("dPick");
        var ok = canPick(it);
        pick.hidden = !ok;
        if (ok) { pick.textContent = isPicked(it) ? "移出选题" : "留作选题"; }
        var ev = $("dEvidence");
        ev.hidden = !(ok && it && it.state !== "官方更新" && it.state !== "官方资料");
        var toDraft = $("dToDraft");
        if (toDraft) { toDraft.hidden = !(it && it.kind !== "site"); }
        $("dSite").hidden = !(it && it.site);
    }

    function togglePick() {
        var it = srcSelected;
        if (!it) { toast("先选一条消息", true); return; }
        var keep = !isPicked(it);
        hostCall("sourcePick", { keep: keep, entry: entryOf(it) }).then(function () {
            var copy = normItem(entryOf(it), "topic");
            if (keep) {
                srcTopics = [copy].concat(srcTopics.filter(function (t) {
                    return !(t.key === copy.key || (copy.url && t.url === copy.url));
                }));
            } else {
                srcTopics = srcTopics.filter(function (t) {
                    return !(t.key === it.key || (it.url && t.url === it.url));
                });
            }
            updatePickButton();
            renderFeed();
            toast(keep ? "已留作选题" : "已移出选题");
        }).catch(function (e) { toast("操作失败：" + e.message, true); });
    }

    function openEvidenceDialog() {
        var it = srcSelected;
        if (!it) { toast("先选一条消息", true); return; }
        var body = document.createElement("div");
        body.className = "src-form";
        var fields = [
            { id: "evUrl", label: "原文链接", type: "text", value: it.url || "" },
            { id: "evPublished", label: "发布日期", type: "date", value: it.published || "" },
            { id: "evExcerpt", label: "补充原文", type: "textarea", value: it.excerpt || "" }
        ];
        var inputs = {};
        fields.forEach(function (f) {
            var row = document.createElement("div");
            row.className = "src-form-row";
            var lab = document.createElement("label");
            lab.textContent = f.label;
            lab.setAttribute("for", f.id);
            var input;
            if (f.type === "textarea") { input = document.createElement("textarea"); } else { input = document.createElement("input"); input.type = f.type; }
            input.id = f.id;
            input.className = "src-form-input";
            input.value = f.value;
            inputs[f.id] = input;
            row.appendChild(lab);
            row.appendChild(input);
            body.appendChild(row);
        });
        openModal({
            title: "补充原文 · " + (it.title || ""),
            body: body,
            buttons: [
                { label: "取消", kind: "ghost", action: function (close) { close(); } },
                {
                    label: "保存", kind: "primary", action: function (close) {
                        var url = inputs.evUrl.value.trim();
                        var excerpt = inputs.evExcerpt.value.trim();
                        if (!url && !excerpt) { toast("链接和原文至少填一样", true); return; }
                        var entry = entryOf(it);
                        entry.url = url || entry.url;
                        entry.published = inputs.evPublished.value || entry.published;
                        entry.excerpt = excerpt;
                        entry.state = "补证待核";
                        entry.isLead = true;
                        if (!entry.key) { entry.key = "evidence|" + (entry.url || entry.title); }
                        hostCall("sourceEvidence", { entry: entry }).then(function () {
                            close();
                            toast("已补充原文，写进补录");
                            it.state = "补证待核";
                            it.isLead = true;
                            it.url = entry.url;
                            it.excerpt = excerpt;
                            loadSourceData();
                        }).catch(function (e) { toast("补充失败：" + e.message, true); });
                    }
                }
            ]
        });
    }

    function fetchSite(site, card) {
        srcSelected = null;
        srcSite = site;
        resetSelection();
        if (card) { card.className = "src-card is-on"; }
        $("dStatus").textContent = "正在打开…";
        $("dStatus").style.color = "#19664F";
        $("dTitle").textContent = site.name;
        $("dDates").textContent = site.url || "";
        $("dActions").hidden = false;
        $("dOpen").textContent = "打开官网";
        $("dOpen").hidden = false;
        $("dShot").hidden = false;
        $("dText").textContent = "";
        $("dPick").hidden = true;
        $("dEvidence").hidden = true;
        hostCall("sourceFetch", { site: site.name, timeout: 30000 }, 45000).then(function (page) {
            srcSitePage = page;
            $("dStatus").textContent = page.status ? "登录态 · " + page.status : "已取页";
            $("dTitle").textContent = page.title || site.name;
            $("dDates").textContent = page.url || "";
            $("dText").textContent = page.text || "（没有取到正文）";
        }).catch(function (e) {
            $("dStatus").textContent = "失败";
            $("dText").textContent = e.message;
        });
    }

    // 复制统一走宿主（08-publish.js 的 copyPlain，落系统剪贴板并回一条消息）。
    // 这里原来还有一份 document.execCommand 的本地实现，同一个名字、后被 08 覆盖，
    // 等于一直没生效；已删——两份同名函数谁生效取决于文件顺序，这种静默覆盖必须清零。
    function detailUrl() {
        if (srcSitePage) { return srcSitePage.url || ""; }
        if (srcSite) { return srcSite.url || ""; }
        return srcSelected ? srcSelected.url || "" : "";
    }

    function openDetailUrl() {
        var url = detailUrl();
        if (!url) { toast("这条没有原文链接", true); return; }
        hostCall("openExternal", { url: url });
    }

    function copyDetailLink() {
        var url = detailUrl();
        if (!url) { toast("这条没有原文链接", true); return; }
        copyPlain(url, "链接");
    }

    function copyDetailText() {
        var text = $("dText").textContent || "";
        if (!text) { toast("还没有内容", true); return; }
        copyPlain(text, "正文");
    }

    function shotDetail() {
        var name = srcSite ? srcSite.name : "";
        if (!name) { toast("截图只对站点取页有效，先到「站点」取一次", true); return; }
        hostCall("sourceShot", { site: name, timeout: 30000 }, 45000).then(function (res) {
            toast("截图已存：" + res.path);
        }).catch(function (e) { toast("截图失败：" + e.message, true); });
    }


    function openExtraDialog() {
        var body = document.createElement("div");
        body.className = "src-form";
        var fields = [
            { id: "extraFrom", label: "发布方", type: "select" },
            { id: "extraTitle", label: "标题", type: "text" },
            { id: "extraDate", label: "发布日期", type: "date" },
            { id: "extraUrl", label: "原文链接", type: "text" },
            { id: "extraBody", label: "正文或摘要", type: "textarea" }
        ];
        var inputs = {};
        fields.forEach(function (f) {
            var row = document.createElement("div");
            row.className = "src-form-row";
            var lab = document.createElement("label");
            lab.textContent = f.label;
            lab.setAttribute("for", f.id);
            var input;
            if (f.type === "select") {
                input = document.createElement("select");
                srcSources.forEach(function (s) {
                    var op = document.createElement("option");
                    op.value = s.name; op.textContent = s.name;
                    input.appendChild(op);
                });
            } else if (f.type === "textarea") {
                input = document.createElement("textarea");
            } else {
                input = document.createElement("input");
                input.type = f.type;
            }
            input.id = f.id;
            input.className = "src-form-input";
            if (f.id === "extraDate") { input.value = today(); }
            inputs[f.id] = input;
            row.appendChild(lab);
            row.appendChild(input);
            body.appendChild(row);
        });
        openModal({
            title: "补录消息",
            body: body,
            buttons: [
                { label: "取消", kind: "ghost", action: function (close) { close(); } },
                {
                    label: "保存", kind: "primary", action: function (close) {
                        var title = inputs.extraTitle.value.trim();
                        if (!title) { toast("标题不能空", true); return; }
                        var entry = {
                            publisher: inputs.extraFrom.value,
                            title: title,
                            published: inputs.extraDate.value,
                            url: inputs.extraUrl.value.trim(),
                            note: inputs.extraBody.value.trim(),
                            state: "手动补录",
                            isLead: true,
                            date: today()
                        };
                        hostCall("sourceAddExtra", { entry: entry }).then(function () {
                            close();
                            toast("已补录");
                            loadSourceData();
                        }).catch(function (e) { toast("补录失败：" + e.message, true); });
                    }
                }
            ]
        });
    }
