    // ---------- 主程序通道 ----------
    var hostSeq = 0;
    var hostPending = {};

    function hostCall(cmd, params, timeoutMs) {
        return new Promise(function (resolve, reject) {
            var id = "h" + (++hostSeq);
            var wait = timeoutMs || 12000;
            var timer = setTimeout(function () {
                if (hostPending[id]) { delete hostPending[id]; reject(new Error("主程序没有响应，请稍后再试。")); }
            }, wait);
            hostPending[id] = {
                resolve: function (v) { clearTimeout(timer); resolve(v); },
                reject: function (e) { clearTimeout(timer); reject(e); }
            };
            chrome.webview.postMessage({ id: id, cmd: cmd, params: params || {} });
        });
    }

    chrome.webview.addEventListener("message", function (event) {
        var m = event.data;
        if (!m) { return; }
        if (m.event) { handleEvent(m.event, m.data); return; }
        var waiter = hostPending[m.id];
        if (!waiter) { return; }
        delete hostPending[m.id];
        if (m.ok) { waiter.resolve(m.result); } else {
            var err = new Error(m.error || "操作失败");
            err.code = m.code || "unknown";
            waiter.reject(err);
        }
    });

    function handleEvent(name, data) {
        if (name === "toast") { toast(data && data.text || "", !!(data && data.error)); return; }
        if (name === "wxProgress") {
            var live = document.querySelector("#modalLayer [data-role=result]");
            if (live) { live.textContent = (data && data.text) || ""; }
            return;
        }
        if (name === "beforeClose") { beforeClose(data && data.request); return; }
        if (name === "diskChanged") { onDiskChanged(data); return; }
        if (name === "newTab") {
            var url = data && data.url ? String(data.url) : "";
            if (!url) { return; }
            addWxTab(url);
        }
        if (name === "wxPopupTab") { adoptWxPopupTab(data && data.id); return; }
    }

    // ---------- 编辑区通道 ----------
    var frameReady = false;
    var frameWaiters = [];
    var frameSeq = 0;
    var framePending = {};

    function ensureFrame() {
        if (frameReady) { return Promise.resolve(); }
        return new Promise(function (resolve, reject) {
            frameWaiters.push(resolve);
            setTimeout(function () { reject(new Error("正文编辑区加载超时，请重新打开工作台。")); }, 10000);
        });
    }

    function frameCall(cmd, args) {
        return ensureFrame().then(function () {
            return new Promise(function (resolve, reject) {
                var id = "f" + (++frameSeq);
                var timer = setTimeout(function () {
                    if (framePending[id]) { delete framePending[id]; reject(new Error("正文编辑区没有响应，请稍后再试。")); }
                }, 10000);
                framePending[id] = {
                    resolve: function (v) { clearTimeout(timer); resolve(v); },
                    reject: function (e) { clearTimeout(timer); reject(e); }
                };
                els.editorFrame.contentWindow.postMessage({ id: id, cmd: cmd, args: args || [] }, "*");
            });
        });
    }

    window.addEventListener("message", function (event) {
        if (!els.editorFrame.contentWindow || event.source !== els.editorFrame.contentWindow) { return; }
        var m = event.data;
        if (!m) { return; }
        if (m.event) {
            if (m.event === "ready") {
                frameReady = true;
                perf.frame = Math.round(performance.now());
                var waiters = frameWaiters; frameWaiters = [];
                waiters.forEach(function (fn) { fn(); });
            } else if (m.event === "dirty") {
                markDirty();
            } else if (m.event === "refresh") {
                refreshWorkbench();
            } else if (m.event === "save") {
                saveDraft();
            } else if (m.event === "localImage") {
                toast("粘贴的是本地截图，能显示，但发布前要换成图片链接。", true);
            } else if (m.event === "pastedImage") {
                savePastedImage(m);
            } else if (m.event === "captionSwept") {
                markDirty();
                toast("图片删掉了，" + (m.count > 1 ? m.count + " 条图注" : "图注") + "也一起删了。");
            }
            return;
        }
        var waiter = framePending[m.id];
        if (!waiter) { return; }
        delete framePending[m.id];
        if (m.ok) { waiter.resolve(m.result); } else { waiter.reject(new Error(m.error || "编辑区操作失败")); }
    });

    // 编辑区粘进来的图：先落盘到 图片\正文\<日期>\，再用相对路径插回正文。
    // 存不下就退回内嵌，至少图不丢，同时明确告诉用户这张图发布时会被拦。
    function savePastedImage(m) {
        hostCall("saveBodyImage", { data: m.dataUrl, name: m.name || "" }).then(function (res) {
            return frameCall("insertLocalImage", [res.path]).then(function () {
                markDirty();
                toast("图已存到 图片\\正文\\" + (res.day || "") + "\\");
            });
        }).catch(function (e) {
            frameCall("image", [m.dataUrl]).then(function () {
                markDirty();
                toast("图没存进图片文件夹（" + e.message + "），先内嵌在正文里了", true);
            }).catch(function (e2) { toast(e2.message, true); });
        });
    }

    // ---------- 状态 ----------
    function applyState(res) {
        if (!res) { return; }
        // 宿主每次快照都带递增序号：比手上旧的直接丢，避免晚到的回包把界面拽回上一版
        if (res.seq && S.seq && res.seq < S.seq) { return; }
        if (res.seq) { S.seq = res.seq; }
        closeNotesPane();
        S.dates = res.dates || [];
        S.dayIndex = res.dayIndex || 0;
        S.draftIndex = res.draftIndex || 0;
        S.day = res.day || null;
        S.stash = res.stash || null;
        S.stashMode = !!res.stashMode;
        S.draft = res.draft || null;
        setLibrary(null, res.libraryCount);   // 条目不在主快照里，这里只跟条数（见 04-wx.js setLibrary）
        S.dirty = false;
        S.loadedKey = "";
        S.ready = true;
        updateSaveState();
        renderAll();
    }

    function renderAll() {
        renderDates();
        renderDrafts();
        renderDoc();
        updateCrumb();
    }

    function updateCrumb() {
        var d = new Date();
        var date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
        els.crumb.textContent = date + " · " + weekdayOf(date) + " · " + pad(d.getHours()) + ":" + pad(d.getMinutes());
        var stashCount = S.stash ? S.stash.count : 0;
        els.stashCount.textContent = stashCount;
        els.stashEntry.classList.toggle("active", S.stashMode);
        els.stashEntry.title = stashCount
            ? "存稿箱有 " + stashCount + " 篇没定日期的稿件"
            : "没定发布日期的稿件放这里，不占日历上的任何一天";
        if (S.stashMode) {
            els.draftDate.textContent = "存稿箱";
            els.draftCount.textContent = stashCount ? "共 " + stashCount + " 篇 · 未定日期" : "";
        } else {
            els.draftDate.textContent = S.day ? S.day.date : "选一个日期";
            els.draftCount.textContent = S.day ? "共 " + S.day.count + " 篇" : "";
        }
        els.dateCount.textContent = "共 " + S.dates.length + " 天";
    }

    function weekdayOf(date) {
        var hit = null;
        S.dates.forEach(function (d) { if (d.date === date) { hit = d.weekday; } });
        return hit || "";
    }

    function renderDates() {
        els.dateList.innerHTML = "";
        if (!S.dates.length) {
            els.dateList.innerHTML = '<p class="rail-empty">还没有任何日期，先新建一个日期开始写稿。</p>';
            return;
        }
        S.dates.forEach(function (d, i) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "date-item" + (!S.stashMode && i === S.dayIndex ? " active" : "");
            b.innerHTML = '<span class="d-date">' + esc(d.date.slice(5)) + '</span><span class="d-week">' + esc(d.weekday) +
                '</span><span class="d-count">' + d.count + '</span>';
            b.title = d.date + " · " + d.weekday + " · " + d.count + " 篇稿件";
            b.dataset.index = i;
            b.addEventListener("click", function () { selectDate(i); });
            b.addEventListener("contextmenu", function (event) {
                event.preventDefault();
                showMenu(event, [{
                    label: "删除 " + d.date + "（" + d.count + " 篇）",
                    danger: true,
                    action: function () { removeDate(); }
                }]);
            });
            els.dateList.appendChild(b);
        });
    }

    // ---------- 转化分级 ----------
    // 按「能不能引来付费用户」分三档，只给自己排期和判优先级用，不进正文。
    var GRADE_NAME = { red: "红", yellow: "黄", blue: "蓝" };
    var GRADE_TEXT = {
        red: "垂直到一个具体人群，有明确购买场景",
        yellow: "方向泛一些，可能吸引部分付费用户",
        blue: "办事指南、便民服务，基本不涉及转化"
    };

    function gradeLabel(grade) {
        if (!grade) { return "未定级"; }
        if (!GRADE_NAME[grade]) { return "未定级"; }
        return GRADE_NAME[grade] + "：" + GRADE_TEXT[grade];
    }

    function gradeButtons() {
        return Array.prototype.slice.call(document.querySelectorAll(".grade-btn"));
    }

    function currentGrade() {
        var on = document.querySelector(".grade-btn.is-on");
        return on ? String(on.getAttribute("data-grade") || "") : "";
    }

    function paintGrade(grade) {
        var g = GRADE_NAME[grade] ? grade : "";
        gradeButtons().forEach(function (b) {
            var on = String(b.getAttribute("data-grade") || "") === g;
            b.classList.toggle("is-on", on);
            b.setAttribute("aria-pressed", on ? "true" : "false");
            b.disabled = !S.draft;
        });
        if (els.gradeHint) { els.gradeHint.textContent = gradeLabel(g) + (S.draft ? "" : "（先选一篇稿件）"); }
    }

    // ---------- 配图 ----------
    // 图片存在 数据\图片\<稿件id>\，稿件里记相对路径。界面可能是 file:// 起，也可能是
    // https://workbench.local 起，所以先走虚拟主机 wbimg.local，失败再退回 file://。
    var IMG_HOST = "https://wbimg.local/";

    function fileSrc(abs) {
        if (!abs) { return ""; }
        var parts = String(abs).replace(/\\/g, "/").split("/");
        var out = [];
        for (var i = 0; i < parts.length; i++) { out.push(i === 0 ? parts[i] : encodeURIComponent(parts[i])); }
        return "file:///" + out.join("/");
    }

    function imgSrc(rel) {
        var path = String(rel || "").replace(/^图片\//, "");
        if (/^https?:\/\//i.test(rel)) { return rel; }
        return IMG_HOST + path.split("/").map(encodeURIComponent).join("/");
    }

    function imageEl(rel, abs, alt) {
        var img = document.createElement("img");
        img.alt = alt || "";
        img.decoding = "async";
        var fellBack = false;
        img.addEventListener("error", function () {
            if (fellBack) { return; }
            fellBack = true;
            var fb = fileSrc(abs);
            if (fb) { img.src = fb; }
        });
        img.src = imgSrc(rel);
        return img;
    }

    function zoomImage(rel, abs) {
        var box = document.createElement("div");
        box.className = "img-zoom";
        box.appendChild(imageEl(rel, abs, "大图"));
        openModal({ title: "看大图", className: "img-modal", body: box, buttons: [] });
    }

    function renderCover() {
        var d = S.draft;
        var isArticle = !!d && d.kind !== "card";
        els.coverRow.hidden = !isArticle;
        if (!isArticle) { return; }
        els.coverSlot.innerHTML = "";
        els.coverSlot.classList.toggle("has-img", !!d.cover);
        if (d.cover) {
            els.coverSlot.appendChild(imageEl(d.cover, d.coverAbs, "封面"));
        } else {
            var span = document.createElement("span");
            span.className = "cover-empty";
            span.textContent = "封面";
            els.coverSlot.appendChild(span);
        }
        els.btnCoverPick.textContent = d.cover ? "换图" : "选图";
        els.btnCoverPick.disabled = false;
        els.btnCoverClear.hidden = !d.cover;
        els.coverHint.textContent = d.cover ? "存草稿时自动上传这张" : "公众号草稿必须有封面";
        if (els.coverSlot) { els.coverSlot.title = els.coverHint.textContent + "，点一下选图"; }
    }

    // 贴图稿左侧的图片预览：一次只显示一张，左右翻页，跟公众号图片消息在手机上翻图的手感一致
    function clampCardPage(total) {
        if (!total) { S.cardPage = 0; return; }
        if (typeof S.cardPage !== "number" || isNaN(S.cardPage) || S.cardPage < 0) { S.cardPage = 0; }
        if (S.cardPage > total - 1) { S.cardPage = total - 1; }
    }

    function pageCardImages(delta) {
        var list = (S.draft && S.draft.images) || [];
        if (list.length < 2) { return; }
        // 到头就停住，不绕回第一张：读者一眼能看出「后面没有图了」
        var next = S.cardPage + delta;
        if (next < 0 || next > list.length - 1) { return; }
        S.cardPage = next;
        renderCardImages();
    }

    function renderCardImages() {
        var d = S.draft;
        var isCard = !!d && d.kind === "card";
        els.cardImages.hidden = !isCard;
        els.canvas.classList.toggle("is-card", isCard);
        if (!isCard) { els.pagerFrame.innerHTML = ""; els.pagerDots.innerHTML = ""; return; }
        var list = d.images || [];
        var abs = d.imagesAbs || [];
        clampCardPage(list.length);
        els.pagerFrame.innerHTML = "";
        els.pagerFrame.classList.toggle("is-empty", !list.length);
        if (list.length) {
            var big = imageEl(list[S.cardPage], abs[S.cardPage], "第 " + (S.cardPage + 1) + " 张配图");
            big.title = "点开看大图";
            big.addEventListener("click", function () { zoomImage(list[S.cardPage], abs[S.cardPage]); });
            els.pagerFrame.appendChild(big);
        } else {
            var hint = document.createElement("span");
            hint.className = "pager-empty";
            hint.textContent = "还没有配图";
            els.pagerFrame.appendChild(hint);
        }
        els.pagerCount.textContent = (list.length ? S.cardPage + 1 : 0) + " / " + list.length;
        els.pagerPrev.disabled = S.cardPage <= 0;
        els.pagerNext.disabled = S.cardPage >= list.length - 1;
        if (!list.length) { els.pagerPrev.disabled = true; els.pagerNext.disabled = true; }
        els.pagerPrev.title = els.pagerPrev.disabled ? "已经是第一张" : "上一张";
        els.pagerNext.title = els.pagerNext.disabled ? "已经是最后一张" : "下一张";
        els.pagerDots.hidden = list.length < 2;
        els.pagerDots.innerHTML = "";
        list.forEach(function (_, i) {
            var dot = document.createElement("button");
            dot.type = "button";
            dot.className = "pager-dot" + (i === S.cardPage ? " is-on" : "");
            dot.title = "第 " + (i + 1) + " 张";
            dot.addEventListener("click", function () { S.cardPage = i; renderCardImages(); });
            els.pagerDots.appendChild(dot);
        });
        els.btnCardImageDel.disabled = !list.length;
        // 图片消息里第一张就是封面，翻到第一页时挂个角标，别让人以为还要另设封面
        if (list.length && S.cardPage === 0) {
            var badge = document.createElement("span");
            badge.className = "pager-badge";
            badge.textContent = "封面";
            els.pagerFrame.appendChild(badge);
        }
        els.cardImagesTip.textContent = list.length
            ? "共 " + list.length + "/20 张，第 1 张就是封面，顺序即发布顺序"
            : "图片消息最多 20 张，第 1 张就是封面";
    }

    // 贴图文末的「原文」：图片消息没有阅读原文，但发表时能关联一篇原文，文末就是可点的原文条
    function cardSource() {
        return {
            url: (S.draft && S.draft.sourceUrl) || "",
            title: (S.draft && S.draft.sourceTitle) || ""
        };
    }

    function renderCardSource() {
        var src = cardSource();
        els.btnCardLinkClear.hidden = !src.url;
        // 没关联原文时不留白，直接说明这一步得等长文发出去：图和文案可以先做好，只有链接要后补
        els.cardSourceBar.hidden = false;
        if (!src.url) {
            els.cardSourceBar.classList.add("is-empty");
            els.cardSourceTitle.textContent = "还没关联原文：图和文案可以先做完，等长文发出去把链接填上来";
            els.cardSourceTitle.title = "";
            return;
        }
        els.cardSourceBar.classList.remove("is-empty");
        els.cardSourceTitle.textContent = src.title || src.url;
        els.cardSourceTitle.title = src.url;
    }

    function applyCardSource() {
        if (!S.draft || S.draft.kind !== "card") { return; }
        var url = (els.cardLinkInput.value || "").trim();
        if (!url) { toast("先填原文链接", true); return; }
        if (!/^https?:\/\//i.test(url)) { toast("链接要以 http:// 或 https:// 开头", true); return; }
        var title = (els.cardLinkTitle.value || "").trim();
        S.draft.sourceUrl = url;
        S.draft.sourceTitle = title;
        markDirty();
        renderCardSource();
        if (title) { toast("原文记下了，发表贴图时在后台关联这一条"); return; }
        // 标题空着就去原文页面读一次，填成后台将来会显示的那一条
        hostCall("linkTitle", { url: url }).then(function (res) {
            var got = (res && res.title) || "";
            if (!got || !S.draft || S.draft.sourceUrl !== url) { return; }
            S.draft.sourceTitle = got;
            els.cardLinkTitle.value = got;
            markDirty();
            renderCardSource();
            toast("标题已从原文页面读出来");
        }).catch(function (e) {
            toast((e && e.message) || "没读到标题，手动填一下", true);
        });
    }

    function clearCardSource() {
        if (!S.draft || S.draft.kind !== "card" || !S.draft.sourceUrl) { return; }
        S.draft.sourceUrl = "";
        S.draft.sourceTitle = "";
        els.cardLinkInput.value = "";
        els.cardLinkTitle.value = "";
        markDirty();
        renderCardSource();
        toast("原文已清掉");
    }


    function pickImage(role) {        if (!S.draft) { return; }
        hostCall("imagePick", { role: role }).then(function (res) {
            if (!res || res.cancel) { return; }
            var paths = res.paths || [];
            var abs = res.abs || [];
            if (!paths.length) { return; }
            if (role === "cover") {
                S.draft.cover = paths[0];
                S.draft.coverAbs = abs[0] || "";
            } else {
                // 官方接口：图片消息最多 20 张，首张即封面，超出的直接不收
                var room = 20 - (S.draft.images || []).length;
                var take = paths.slice(0, Math.max(0, room));
                if (take.length < paths.length) { toast("图片消息最多 20 张，多出的 " + (paths.length - take.length) + " 张没加进来", true); }
                S.draft.images = (S.draft.images || []).concat(take);
                S.draft.imagesAbs = (S.draft.imagesAbs || []).concat(abs.slice(0, take.length));
                S.cardPage = S.draft.images.length - 1;   // 翻到刚加的那张
            }
            S.dirty = true;
            updateSaveState();
            renderCover();
            renderCardImages();
            toast(role === "cover" ? "封面换成这张了，保存后生效" : "加了 " + paths.length + " 张图，保存后生效");
        }).catch(function (e) { toast(e.message, true); });
    }

    function clearCover() {
        if (!S.draft || !S.draft.cover) { return; }
        S.draft.cover = "";
        S.draft.coverAbs = "";
        S.dirty = true;
        updateSaveState();
        renderCover();
        toast("封面已移除，保存后归档未再使用的旧图");
    }

    function removeCardImage(index) {
        if (!S.draft) { return; }
        var list = S.draft.images || [];
        var abs = S.draft.imagesAbs || [];
        if (index < 0 || index >= list.length) { return; }
        list.splice(index, 1);
        abs.splice(index, 1);
        S.draft.images = list;
        S.draft.imagesAbs = abs;
        S.dirty = true;
        updateSaveState();
        renderCardImages();
        toast("移除了第 " + (index + 1) + " 张，保存后生效");
    }

    function renderDrafts() {        els.draftList.innerHTML = "";
        var inStash = !!S.stashMode;
        var list = inStash ? (S.stash && S.stash.drafts) : (S.day && S.day.drafts);
        if (!list) { return; }
        if (!list.length) {
            els.draftList.innerHTML = inStash
                ? '<p class="rail-empty">存稿箱是空的。点下面「＋ 文章」先起一篇，定好日期再移出去。</p>'
                : '<p class="rail-empty">这一天还没有稿件，用下面的「＋ 文章」开始。</p>';
            return;
        }
        list.forEach(function (d) {
            var row = document.createElement("div");
            var active = inStash ? (!!S.stash && d.index === S.stash.index) : (d.index === S.draftIndex);
            row.className = "draft-item" + (active ? " active" : "");
            row.dataset.index = d.index;
            var label = (d.kind === "card" ? "贴图 " : "文章 ") + pad(d.number);
            var dot = GRADE_NAME[d.grade]
                ? '<span class="grade-dot ' + d.grade + '" title="转化分级 ' + gradeLabel(d.grade) + '"></span>'
                : '';
            row.innerHTML = '<span class="badge ' + (d.kind === "card" ? "card" : "article") + '">' + label + '</span>' +
                dot + '<span class="draft-title">' + esc(d.title) + '</span>';
            row.title = d.title + (inStash ? "（存稿，未定发布日期）" : "");
            bindDraftDrag(row, d, inStash);
            row.addEventListener("contextmenu", function (event) {
                event.preventDefault();
                if (inStash) {
                    showMenu(event, [{
                        label: "指定发布日期…",
                        action: function () { askStashDate(); }
                    }, {
                        label: "收藏本篇",
                        action: function () { favoriteDraft(d.index); }
                    }, {
                        label: "删除《" + d.title + "》",
                        danger: true,
                        action: function () { removeDraft(); }
                    }]);
                } else {
                    var menu = [];
                    if (d.kind !== "card") {
                        menu.push({ label: "转成贴图", action: function () { convertToCard(); } });
                    }
                    menu.push({ label: "收藏本篇", action: function () { favoriteDraft(d.index); } });
                    menu.push({ label: "移入存稿箱", action: function () { draftToStash(d.index); } });
                    menu.push({ label: "删除《" + d.title + "》", danger: true, action: function () { removeDraft(); } });
                    showMenu(event, menu);
                }
            });
            els.draftList.appendChild(row);
        });
    }

    // 摘要和目标受众都是「一进稿子就整段看得见」的字段：高度跟着内容长，超过上限再滚动
    function fitField(el, maxHeight) {
        if (!el) { return; }
        el.style.height = "auto";
        var h = el.scrollHeight;
        if (h > 0) { el.style.height = (h > maxHeight ? maxHeight : h) + "px"; }
        el.style.overflowY = (h > maxHeight) ? "auto" : "hidden";
    }
    function fitSummary() { fitField(els.summary, 104); }
    function fitAudience() { fitField(els.audience, 190); }
    window.addEventListener("resize", function () { fitSummary(); fitAudience(); });

    // 宽屏时把封面和转化分级挪到正文左边的空白处，窄屏再收回顶部，避免把正文挤没了
    function placeMetaRail() {
        var rail = $("penRail");
        var canvas = $("canvas");
        if (!rail || !canvas || !els.coverRow || !els.gradeRow) { return; }
        var isArticle = !!S.draft && S.draft.kind !== "card";
        // 竖栏只能待在纸张左边的空白里，宽度按实际留白算，最多 240，太窄就收回顶部
        var paperW = (els.editorFrame && !els.editorFrame.hidden) ? els.editorFrame.offsetWidth : 0;
        var gutter = paperW ? (canvas.clientWidth - paperW) / 2 : 0;
        var railW = Math.min(240, Math.floor(gutter - 24));
        var toRail = isArticle && railW >= 150;
        if (toRail) { canvas.style.setProperty("--rail-w", railW + "px"); }
        else { canvas.style.removeProperty("--rail-w"); }
        if (toRail) {
            $("penCoverHost").appendChild(els.coverRow);
            $("penGradeHost").appendChild(els.gradeRow);
        } else {
            $("titleRow").appendChild(els.coverRow);
            $("summaryRow").appendChild(els.gradeRow);
        }
        rail.hidden = !toRail;
        canvas.classList.toggle("has-rail", toRail);
    }
    window.addEventListener("resize", placeMetaRail);

    function renderDoc() {
        var draft = S.draft;
        var isArticle = !!draft && draft.kind !== "card";
        els.title.disabled = !draft;
        els.title.value = draft ? draft.title : "";
        els.summary.value = draft ? (draft.summary || "") : "";
        els.summaryRow.hidden = !isArticle;
        fitSummary();
        els.audience.value = draft ? (draft.audience || "") : "";
        els.audience.disabled = !draft;
        fitAudience();
        paintGrade(draft ? (draft.grade || "") : "");
        els.tools.hidden = !isArticle;
        els.editorFrame.hidden = !isArticle;
        els.cardText.hidden = !(draft && draft.kind === "card");
        els.cardTextCol.hidden = !(draft && draft.kind === "card");
        els.emptyState.hidden = !!draft;
        renderCover();
        renderCardImages();
        renderOriginBar();
        placeMetaRail();

        if (isArticle) {
            var where = S.stashMode ? "stash:" + (S.stash ? S.stash.index : 0) : S.dayIndex + ":" + S.draftIndex;
            var key = where + ":" + draft.title + ":" + (draft.fragment || "").length;
            if (S.loadedKey !== key) {
                S.loadedKey = key;
                frameCall("setHtml", [draft.fragment || ""]).catch(function (e) { toast(e.message, true); });
            }
        }
        if (draft && draft.kind === "card") {
            els.cardText.value = draft.text || "";
            els.cardLinkInput.value = draft.sourceUrl || "";
            els.cardLinkTitle.value = draft.sourceTitle || "";
            renderCardSource();
        }
        updateButtons();
        els.btnCopyText.textContent = draft && draft.kind === "card" ? "复制文案" : "复制正文";
    }

    function updateButtons() {
        var draft = S.draft;
        var isArticle = !!draft && draft.kind !== "card";
        $("deviceSwitch").hidden = false;
        els.btnSave.disabled = !draft;
        els.btnCopyText.disabled = !draft;
        els.btnCopyRich.disabled = !isArticle;
        els.btnPreview.disabled = !isArticle;
        els.btnAddArticle.disabled = !(S.day || S.stashMode);
        els.btnAddCard.disabled = !(S.day || S.stashMode);
        Array.prototype.forEach.call(els.tools.querySelectorAll(".tool"), function (btn) {
            btn.disabled = !isArticle;
        });
    }

    function markDirty() {
        if (!S.draft) { return; }
        if (!S.dirty) {
            S.dirty = true;
            updateSaveState();
            setStatus("有未保存的改动");
        }
    }

    function updateSaveState() {
        if (S.dirty) {
            els.saveState.className = "save-state dirty";
            els.saveState.lastElementChild.textContent = "未保存";
        } else {
            els.saveState.className = "save-state";
            els.saveState.lastElementChild.textContent = "已保存";
        }
    }

    function setStatus(text) { els.statusText.textContent = text; }

