    // ---------- 信源页：列表、选题、管理、站点卡片与站点面板 ----------
    // 这一段只负责"把 srcItems / srcTopics / srcSites 画成页面"，不碰加载与落盘。
    // 台账有自己的文件（06-source-ledger.js），线索流的卡片骨架与详情在 06-source-core.js。

    function renderSource() {
        var q = keyword();
        // 汇总页最上面先放台账概览：大多数时候采集没有新东西，这一块才是每天要看的地方
        if (!q) { renderLedgerOverview(); }
        var pub = $("srcPublisher").value;
        var recs = srcItems.filter(function (it) {
            return (!pub || it.publisher === pub) && hitKeyword(it, q) && quickHit(it);
        });
        var insp = srcInspect.filter(function (it) {
            return !q || ((it.publisher || "") + " " + (it.column || "") + " " + (it.summary || "") + " " + (it.listUrl || "")).indexOf(q) >= 0;
        });
        var verified = recs.filter(function (it) { return it.state === "官方更新"; });
        var expired = verified.filter(isExpired);
        var active = verified.filter(function (it) { return expired.indexOf(it) < 0; });
        var leads = recs.filter(function (it) { return (it.isLead && it.state !== "官方更新") || /补证待核|手动补录/.test(it.state); });
        var refs = recs.filter(function (it) { return it.state === "官方资料"; });
        var failures = insp.filter(function (it) { return /读取失败|正文读取失败/.test(it.state || ""); });

        var mWrite = $("mWrite");
        mWrite.textContent = "可写 " + active.length + (expired.length ? "，过期 " + expired.length : "");
        mWrite.style.color = expired.length ? "#A03A2F" : "#54645F";
        $("mPending").textContent = "待核 " + leads.length;
        $("mMaterial").textContent = "资料 " + refs.length;
        var mPatrol = $("mPatrol");
        if (failures.length) {
            mPatrol.textContent = "巡检异常 " + failures.length;
            mPatrol.style.color = "#A03A2F";
        } else {
            mPatrol.textContent = "巡检 " + insp.length + " 栏目";
            mPatrol.style.color = "#54645F";
        }

        var rangeText = srcDays === 1 ? "今天" : "近 " + srcDays + " 天";
        // 未归类不是"没栏"，是规则没覆盖到：把它说出来，否则人以为自己看全了
        var loose = recs.filter(function (it) { return !it.columnKey; }).length;
        addLabel(rangeText + " · 按发文日期降序（" + recs.length + " 条，可写 " + active.length + "）" +
            (loose ? "，其中 " + loose + " 条未归类" : ""));
        if (!recs.length) {
            addLabel(q ? "没有匹配「" + q + "」的条目。" : "这个范围内没有记录。");
            return;
        }
        var hasToday = recs.some(function (it) { return displayDay(it).key === todayKey; });
        if (loose) {
            addLabel("有 " + loose + " 条没命中任何栏目规则。到「栏目管理」补关键词 / 站点 / 域名，或者确认它们本来就不重要。", true);
        }
        if (!hasToday) {
            addLabel("今日无新增。以下是" + rangeText + "仍在有效期内的 " + active.length + " 条，其余为线索与历史资料。");
        }

        var buckets = {};
        recs.forEach(function (it) {
            var day = displayDay(it);
            if (!buckets[day.key]) { buckets[day.key] = []; }
            buckets[day.key].push(it);
        });
        var cut = new Date(); cut.setDate(cut.getDate() - 30);
        var cutKey = cut.getFullYear() + "-" + pad2(cut.getMonth() + 1) + "-" + pad2(cut.getDate());
        var curYear = todayKey.slice(0, 4);
        var older = [];

        Object.keys(buckets).sort().reverse().forEach(function (dayKey) {
            var items = buckets[dayKey];
            var rows = items.map(function (it) {
                var exp = isExpired(it);
                return { it: it, state: exp ? "已过期" : it.state, rank: exp ? 4 : (it.state === "官方更新" ? 0 : (/补证待核|手动补录/.test(it.state) || it.isLead ? 1 : 3)), expires: confirmedExpiry(it) };
            });
            rows.sort(function (a, b) {
                if (a.rank !== b.rank) { return a.rank - b.rank; }
                return (a.expires || "9999").localeCompare(b.expires || "9999");
            });
            var noWrite = !rows.some(function (r) { return r.state === "官方更新"; });
            if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey) && dayKey < cutKey && noWrite) {
                older = older.concat(rows);
                return;
            }
            var dayLabel = /^\d{4}-\d{2}-\d{2}$/.test(dayKey) ? (dayKey.slice(0, 4) !== curYear ? dayKey : dayKey.slice(5)) : dayKey;
            var writeCount = rows.filter(function (r) { return r.state === "官方更新"; }).length;
            addLabel(dayLabel + " · " + rows.length + " 条 · 可写 " + writeCount + (dayKey === todayKey ? " · 今天" : ""), true);
            var inferred = items.filter(function (it) { return displayDay(it).inferred; }).length;
            if (inferred) { addLabel(inferred + " 条没有可靠发文日期，按收录日期归入。"); }
            rows.forEach(function (r) {
                if (r.state === "已过期") {
                    var copy = {};
                    Object.keys(r.it).forEach(function (k) { copy[k] = r.it[k]; });
                    copy.state = "已过期";
                    makeCard(copy, true);
                } else if (r.state === "官方更新") {
                    makeCard(r.it, false);
                } else {
                    makeCard(r.it, true);
                }
            });
        });

        if (older.length) {
            addLabel("更早的资料（" + older.length + " 条，发文日期超过 30 天）", true);
            older.forEach(function (r) { makeCard(r.it, true); });
        }

        if (insp.length) {
            var tail = insp.length + " 个栏目" + (failures.length ? "，" + failures.length + " 个异常" : "");
            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "src-btn src-toggle";
            btn.textContent = (srcShowChecks ? "收起栏目巡检" : "展开栏目巡检") + "（" + tail + "）";
            btn.addEventListener("click", function () { srcShowChecks = !srcShowChecks; renderFeed(); });
            $("srcFeed").appendChild(btn);
            if (srcShowChecks) {
                insp.forEach(function (item) {
                    makeCard(normItem(item, "inspect"), false);
                });
            }
        }
    }

    function pad2(n) { return (n < 10 ? "0" : "") + n; }

    function renderTopics() {
        clearMetrics();
        var q = keyword();
        var list = srcTopics.filter(function (it) { return hitKeyword(it, q); });
        if (!list.length) { addLabel("还没有留作选题的消息。"); return; }
        list.forEach(function (it) { makeCard(it, false); });
    }

    function renderManage() {
        clearMetrics();
        var q = keyword();
        var list = srcSources.filter(function (s) {
            if (!q) { return true; }
            var hay = [s.name, s.type, s.note].concat((s.channels || []).map(function (ch) { return (ch.name || "") + " " + (ch.kind || "") + " " + (ch.note || ""); })).join(" ");
            return hay.indexOf(q) >= 0;
        });
        var total = 0, auto = 0;
        list.forEach(function (s) {
            (s.channels || []).forEach(function (ch) {
                if (!ch) { return; }
                total++;
                if (ch.mode === "auto") { auto++; }
            });
        });
        addLabel(list.length + " 个信源 · " + total + " 个渠道 · 可自动巡查 " + auto + " 个");
        var groups = {};
        list.forEach(function (s) { (groups[s.type || "未分组"] = groups[s.type || "未分组"] || []).push(s); });
        Object.keys(groups).sort().forEach(function (type) {
            addLabel(type + "（" + groups[type].length + "）", true);
            groups[type].forEach(function (s) {
                var entry = {
                    kind: "source", key: "source|" + s.name, title: s.name, publisher: type,
                    state: s.url ? "官方入口" : "入口待核", url: s.url || "", note: s.note || "",
                    published: "", date: "", expires: "", isLead: false
                };
                makeCard(entry, true);
            });
        });
    }

    function siteCardState(site, stState) {
        if (stState === "已登录") { return "官方入口"; }
        if (stState === "需登录" || stState === "未登录") { return "待核线索"; }
        if (stState === "读取失败") { return "补证待核"; }
        return site.needsLogin ? "待核线索" : "官方入口";
    }

    function renderSites() {
        clearMetrics();
        var q = keyword();
        addLabel("站点入口（" + srcSites.length + " 个，各自独立登录态）", true);
        var needCount = 0;
        srcSites.forEach(function (site) {
            if (q && (site.name || "").indexOf(q) < 0) { return; }
            var st = srcStatus[site.profile] || null;
            var stState = st ? (st.state || "") : "";
            var cardState = siteCardState(site, stState);
            if (cardState === "待核线索") { needCount++; }
            var title = stState === "需登录" ? site.name + "（需登录）" : site.name;
            var entry = {
                kind: "site", key: "site|" + site.profile + "|" + site.url, title: title,
                publisher: site.group || "", state: cardState, stateLabel: stState || "未体检",
                url: site.url || "",
                published: st ? (st.checkedAt || "") : "", date: "", expires: "", isLead: false,
                note: (site.note || "") + (st ? ("\n" + "体检 " + stState + " · " + (st.checkedAt || "") + "\n证据：" + (st.evidence || "")) : "\n未体检（点「体检登录态」）"),
                site: site
            };
            makeCard(entry, true);
        });
        if (needCount) {
            $("mPending").textContent = "需登录 " + needCount;
            $("mPending").style.color = "#8A5A12";
            $("mPending").style.display = "";
        }
    }


    var siteOpen = false;
    var siteExpanded = false;

    function sendSiteRect() {
        if (!siteOpen) { return; }
        var body = $("srcSiteBody");
        if (!body) { return; }
        var r = body.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) { return; }
        hostCall("sourceSiteRect", {
            x: Math.round(r.left), y: Math.round(r.top),
            w: Math.round(r.width), h: Math.round(r.height)
        }).catch(function () { });
    }

    function openSitePane(site) {
        if (!site) { toast("这条不是站点", true); return; }
        siteOpen = true;
        siteExpanded = false;
        $("sourcePage").className = "source-page has-site";
        $("srcSitePane").hidden = false;
        $("srcSiteName").textContent = site.name || "站点";
        $("srcSiteHint").textContent = "正在打开…";
        $("btnSiteExpand").textContent = "展开";
        setTimeout(function () {
            var r = $("srcSiteBody").getBoundingClientRect();
            hostCall("sourceSiteOpen", {
                site: site.name, url: site.url || "",
                x: Math.round(r.left), y: Math.round(r.top),
                w: Math.round(r.width), h: Math.round(r.height),
                timeout: 35000
            }, 45000).then(function (page) {
                $("srcSiteHint").textContent = (page.status ? "登录态 · " + page.status : "已打开") + (page.title ? "  ·  " + page.title : "");
            }).catch(function (e) {
                $("srcSiteHint").textContent = "打开失败：" + e.message;
            });
        }, 80);
    }

    function closeSitePane() {
        if (!siteOpen) { return; }
        siteOpen = false;
        siteExpanded = false;
        $("sourcePage").className = "source-page";
        $("srcSitePane").hidden = true;
        $("srcSiteName").textContent = "站点";
        $("srcSiteHint").textContent = "";
        $("btnSiteExpand").textContent = "展开";
        hostCall("sourceSiteClose").catch(function () { });
    }

    function reloadSitePane() {
        if (!siteOpen) { toast("先打开一个站点", true); return; }
        $("srcSiteHint").textContent = "正在重新加载…";
        hostCall("sourceSiteReload").then(function () {
            $("srcSiteHint").textContent = "已重新加载";
        }).catch(function (e) { $("srcSiteHint").textContent = "重载失败：" + e.message; });
    }

    function detectSitePane() {
        if (!siteOpen || !srcSelected || !srcSelected.site) { toast("先选一个站点", true); return; }
        $("srcSiteHint").textContent = "正在读取当前页面…";
        hostCall("sourceSiteDetect", { site: srcSelected.site.name, timeout: 30000 }, 45000).then(function (res) {
            $("srcSiteHint").textContent = "登录态 · " + (res.status || "未知") + (res.detail ? "  ·  " + res.detail : "");
        }).catch(function (e) { $("srcSiteHint").textContent = "检测失败：" + e.message; });
    }

    function toggleSiteExpand() {
        if (!siteOpen) { return; }
        siteExpanded = !siteExpanded;
        $("sourcePage").className = "source-page has-site" + (siteExpanded ? " site-wide" : "");
        $("btnSiteExpand").textContent = siteExpanded ? "还原" : "展开";
        setTimeout(sendSiteRect, 80);
    }

