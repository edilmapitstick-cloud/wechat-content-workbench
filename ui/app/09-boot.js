    // ---------- 启动 ----------
    function today() {
        var d = new Date();
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    }

    function boot() {
        todayKey = today();
        els.newDate.value = today();
        try { deviceMode = localStorage.getItem("wb.device") === "pc" ? "pc" : "phone"; } catch (e) { deviceMode = "phone"; }
        setDevice(deviceMode);
        setInterval(function () {
            var d = new Date();
            var date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
            els.crumb.textContent = date + " · " + weekdayOf(date) + " · " + pad(d.getHours()) + ":" + pad(d.getMinutes());
        }, 30000);
        hostCall("boot").then(function (res) {
            perf.boot = Math.round(performance.now());
            applyState(res);

            perf.state = Math.round(performance.now());
            els.boot.hidden = true;
            els.app.hidden = false;
            setStatus("就绪");
            updateButtons();
            // 配置读不出来/模板写不出：不给红字弹窗就别打扰，但一定要说出来，否则用户以为"插入功能坏了"
            if (res && res.cfgError) { toast(res.cfgError, true); }
            startMirrorAutosave();
            // 栏目导航要在打开信源页之前就画好，否则第一次点进去是空的一列
            loadColumns().catch(function () { });
            // 空库首启：给三步引导（每台机器只弹一次）
            setTimeout(function () { maybeShowWelcome(); }, 400);
            if (res && res.mirror) { offerMirror(res.mirror); }
            refreshFavorites().catch(function () { });
            if (window.chrome && chrome.webview) {
                chrome.webview.postMessage({ cmd: "ready", ms: Math.round(performance.now()), marks: JSON.stringify(perf) });
            }
        }).catch(function (e) {
            els.bootTip.textContent = "启动失败：" + e.message;
            els.bootTip.style.color = "#C23934";
        });
    }

    // ---------- 自动化验收（由主程序 --uitest 调用，仅在临时副本上运行） ----------
    function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

    async function waitFor(check, ms) {
        var start = Date.now();
        while (Date.now() - start < ms) {
            if (check()) { return true; }
            await sleep(60);
        }
        return false;
    }

    async function applyHost(res) { applyState(res); return res; }

    // ---------- 自动化验收入口（断言本身在 ui/uitest.js，按组跑、互不牵连） ----------
    window.__wbTestApi = function () {
        return {
            $: $, S: S, els: els,
            frameCall: frameCall, hostCall: hostCall, sleep: sleep, waitFor: waitFor,
            saveDraft: saveDraft, collectEditor: collectEditor, applyHost: applyHost,
            applyLibraryState: applyLibraryState, collectPubItems: collectPubItems,
            showCheck: showCheck, showDraftForm: showDraftForm, renderFeed: renderFeed,
            renderCover: renderCover, renderCardImages: renderCardImages,
        renderDrafts: function () { renderDrafts(); }, renderDates: function () { renderDates(); },
            applyCardSource: applyCardSource, clearCardSource: clearCardSource,
            renderCardSource: renderCardSource, cardSource: cardSource,
            ensureFrame: ensureFrame, setMode: setMode, openWxPane: openWxPane, withWxRect: withWxRect,
            loadColumns: loadColumns, renderColumns: renderColumns, editColumn: editColumn,
            saveColumns: saveColumns, srcColumns: function () { return srcColumns; },
            columnName: columnName,
            toDraftFromSelected: toDraftFromSelected, maybeShowWelcome: maybeShowWelcome,
            openMaintenance: openMaintenance, appendFunnel: appendFunnel,
            firstDraft: firstDraft, renderOriginBar: renderOriginBar,
            closeModal: function () { if (activeModal) { activeModal.close(); } },
            wx: {
                tabs: function () { return wxTabs; },
                setTabs: function (list) { wxTabs = list; },
                active: function () { return wxActive; },
                setActive: function (i) { wxActive = i; },
                isOpen: function () { return wxOpen; },
                setSeq: function (n) { wxTabSeq = n; },
                add: function (url) { return addWxTab(url); },
                activate: function (i) { return activateWxTab(i); },
                close: function (i) { return closeWxTab(i); }
            }
        };
    };

    window.__uitest = function () {
        if (!window.__wbUitest) {
            window.__uitestReport = JSON.stringify({ steps: [], suites: [], failures: 1, error: "ui/uitest.js 没加载" });
            return;
        }
        return window.__wbUitest(window.__wbTestApi());
    };

    // ---------- 合集：给关键词回复整理的文章索引 ----------
    // 一个合集 = 一个关键词 + 若干子栏 + 子栏下的文章条目。
    // 条目必须有线上链接，草稿没地址，后台关键词回复只能挂已发表文章。
    var HJ = { list: [], index: -1, file: "", dirty: false, timer: 0 };

    function hjUid(prefix) {
        return prefix + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    }

    function hjCur() {
        if (HJ.index < 0 || HJ.index >= HJ.list.length) { return null; }
        return HJ.list[HJ.index];
    }

    function hjCount(c) {
        var n = 0;
        (c.sections || []).forEach(function (s) { n += (s.items || []).length; });
        return n;
    }

    function hjSay(text) { $("hjHint").textContent = text || ""; }

    function hjLoad() {
        return hostCall("collectionsLoad").then(function (res) {
            HJ.list = res.list || [];
            HJ.file = res.file || "";
            if (HJ.index >= HJ.list.length) { HJ.index = HJ.list.length - 1; }
            if (HJ.index < 0 && HJ.list.length > 0) { HJ.index = 0; }
            hjRenderList();
            hjRenderDoc();
            hjSay(HJ.list.length ? ("共 " + HJ.list.length + " 个合集") : "还没有合集，点右上角 ＋ 新建");
        }).catch(function (e) { toast(e.message, true); });
    }

    function hjTouch() {
        HJ.dirty = true;
        hjSay("正在保存…");
        if (HJ.timer) { clearTimeout(HJ.timer); }
        HJ.timer = setTimeout(function () { HJ.timer = 0; hjSave(); }, 700);
    }

    function hjSave() {
        if (!HJ.dirty) { return Promise.resolve(); }
        HJ.dirty = false;
        return hostCall("collectionsSave", { list: HJ.list }).then(function (res) {
            hjSay("已保存，共 " + (res.count || HJ.list.length) + " 个合集");
        }).catch(function (e) {
            HJ.dirty = true;
            hjSay("保存失败：" + e.message);
            toast(e.message, true);
        });
    }

    function hjIsUrl(value) {
        return /^https?:\/\/[^\s]+$/i.test((value || "").trim());
    }

    function hjRenderList() {
        var box = $("hjList");
        box.textContent = "";
        HJ.list.forEach(function (c, i) {
            var card = document.createElement("button");
            card.type = "button";
            card.className = "hj-card" + (i === HJ.index ? " is-on" : "");
            var name = document.createElement("span");
            name.className = "hj-card-name";
            name.textContent = c.name || "未命名合集";
            var meta = document.createElement("span");
            meta.className = "hj-card-meta";
            meta.textContent = (c.keyword ? "关键词：" + c.keyword + "　" : "") + hjCount(c) + " 篇";
            card.appendChild(name);
            card.appendChild(meta);
            card.addEventListener("click", function () {
                HJ.index = i;
                hjRenderList();
                hjRenderDoc();
            });
            box.appendChild(card);
        });
    }

    function hjRenderDoc() {
        var c = hjCur();
        $("hjName").value = c ? (c.name || "") : "";
        $("hjKeyword").value = c ? (c.keyword || "") : "";
        $("hjIntro").value = c ? (c.intro || "") : "";
        var box = $("hjSections");
        box.textContent = "";
        if (!c) {
            var empty = document.createElement("div");
            empty.className = "hj-empty";
            empty.textContent = "左边新建一个合集：一个合集对应后台的一个关键词回复，下面按子栏放已发表的文章。";
            box.appendChild(empty);
            return;
        }
        (c.sections || []).forEach(function (sec, si) {
            box.appendChild(hjSecNode(c, sec, si));
        });
    }

    function hjSecNode(collection, sec, si) {
        var wrap = document.createElement("div");
        wrap.className = "hj-sec";

        var head = document.createElement("div");
        head.className = "hj-sec-head";
        var title = document.createElement("input");
        title.type = "text";
        title.className = "hj-sec-title";
        title.spellcheck = false;
        title.value = sec.title || "";
        title.placeholder = "子栏名，例：开工前要弄清的事";
        title.addEventListener("input", function () {
            sec.title = title.value;
            hjTouch();
        });
        head.appendChild(title);

        var acts = document.createElement("div");
        acts.className = "hj-sec-acts";
        var up = document.createElement("button");
        up.type = "button"; up.className = "hj-mini"; up.textContent = "↑"; up.title = "上移";
        up.addEventListener("click", function () {
            if (si <= 0) { return; }
            var list = collection.sections;
            list.splice(si - 1, 0, list.splice(si, 1)[0]);
            hjRenderDoc(); hjTouch();
        });
        var down = document.createElement("button");
        down.type = "button"; down.className = "hj-mini"; down.textContent = "↓"; down.title = "下移";
        down.addEventListener("click", function () {
            var list = collection.sections;
            if (si >= list.length - 1) { return; }
            list.splice(si + 1, 0, list.splice(si, 1)[0]);
            hjRenderDoc(); hjTouch();
        });
        var del = document.createElement("button");
        del.type = "button"; del.className = "hj-mini"; del.textContent = "✕"; del.title = "删掉这个子栏";
        del.addEventListener("click", function () {
            var list = collection.sections;
            if ((sec.items || []).length && !window.confirm("「" + (sec.title || "这个子栏") + "」里还有 " + sec.items.length + " 篇文章，一起删掉？")) { return; }
            list.splice(si, 1);
            hjRenderDoc(); hjTouch();
        });
        acts.appendChild(up); acts.appendChild(down); acts.appendChild(del);
        head.appendChild(acts);
        wrap.appendChild(head);

        var items = document.createElement("div");
        items.className = "hj-items";
        (sec.items || []).forEach(function (item, ii) {
            items.appendChild(hjItemNode(sec, item, ii));
        });
        wrap.appendChild(items);

        var add = document.createElement("div");
        add.className = "hj-add";
        var url = document.createElement("input");
        url.type = "text";
        url.spellcheck = false;
        url.placeholder = "粘贴文章链接 https://mp.weixin.qq.com/s/…，回车添加";
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn soft sm";
        btn.textContent = "添加";
        var busy = false;
        function addItem() {
            if (busy) { return; }
            var value = url.value.trim();
            if (!hjIsUrl(value)) { toast("先粘一条 http/https 文章链接", true); url.focus(); return; }
            var exists = (sec.items || []).some(function (x) { return (x.url || "").trim() === value; });
            if (exists) { toast("这个链接已经在这一栏里了", true); return; }
            busy = true;
            btn.disabled = true;
            hostCall("linkTitle", { url: value }).then(function (res) {
                return res.title || "";
            }).catch(function () {
                return "";
            }).then(function (titleText) {
                busy = false;
                btn.disabled = false;
                sec.items = sec.items || [];
                sec.items.push({
                    title: titleText || "",
                    url: value,
                    articleId: "",
                    note: "",
                    addedAt: today()
                });
                url.value = "";
                hjRenderDoc();
                hjTouch();
                if (!titleText) { toast("没抓到标题，链接已加上，手动补一下标题"); }
            });
        }
        btn.addEventListener("click", addItem);
        url.addEventListener("keydown", function (event) {
            if (event.key === "Enter") { event.preventDefault(); addItem(); }
        });
        add.appendChild(url);
        add.appendChild(btn);
        wrap.appendChild(add);

        return wrap;
    }

    function hjItemNode(sec, item, ii) {
        var row = document.createElement("div");
        row.className = "hj-row";

        var title = document.createElement("input");
        title.type = "text";
        title.spellcheck = false;
        title.placeholder = "文章标题";
        title.value = item.title || "";
        title.addEventListener("input", function () {
            item.title = title.value;
            hjTouch();
        });

        var url = document.createElement("input");
        url.type = "text";
        url.spellcheck = false;
        url.className = "hj-url" + (!item.url || hjIsUrl(item.url) ? "" : " is-bad");
        url.placeholder = "原文链接";
        url.value = item.url || "";
        url.addEventListener("change", function () {
            item.url = url.value.trim();
            url.className = "hj-url" + (!item.url || hjIsUrl(item.url) ? "" : " is-bad");
            hjTouch();
        });

        var open = document.createElement("button");
        open.type = "button";
        open.className = "hj-mini";
        open.textContent = "↗";
        open.title = "用系统浏览器打开";
        open.addEventListener("click", function () {
            if (!hjIsUrl(item.url)) { toast("这条还没有有效链接", true); return; }
            hostCall("openExternal", { url: item.url.trim() }).catch(function (e) { toast(e.message, true); });
        });

        var del = document.createElement("button");
        del.type = "button";
        del.className = "hj-mini";
        del.textContent = "✕";
        del.title = "从这一栏删掉";
        del.addEventListener("click", function () {
            sec.items.splice(ii, 1);
            hjRenderDoc();
            hjTouch();
        });

        row.appendChild(title);
        row.appendChild(url);
        row.appendChild(open);
        row.appendChild(del);
        return row;
    }

    function hjCopyList() {
        var c = hjCur();
        if (!c) { toast("先选一个合集", true); return; }
        var lines = [];
        lines.push("合集：" + (c.name || "未命名合集") + (c.keyword ? "（关键词：" + c.keyword + "）" : ""));
        if (c.intro) { lines.push(c.intro); }
        lines.push("");
        (c.sections || []).forEach(function (sec, si) {
            lines.push((si + 1) + "、" + (sec.title || "未命名子栏"));
            (sec.items || []).forEach(function (item, ii) {
                lines.push("  " + (ii + 1) + ". " + (item.title || "（没标题）"));
                lines.push("     " + (item.url ? item.url : "（待补链接）"));
            });
            lines.push("");
        });
        copyPlain(lines.join("\n").replace(/\n+$/, ""), "素材清单");
    }

    function hjCopyText() {
        var c = hjCur();
        if (!c) { toast("先选一个合集", true); return; }
        var kw = (c.keyword || "").trim();
        var lines = [];
        lines.push(c.intro || (kw ? "回复「" + kw + "」可看这些文章：" : "这些文章可以慢慢看："));
        lines.push("");
        (c.sections || []).forEach(function (sec) {
            lines.push("【" + (sec.title || "未命名子栏") + "】");
            (sec.items || []).forEach(function (item) {
                lines.push("· " + (item.title || "（没标题）"));
            });
            lines.push("");
        });
        lines.push("（公众号里纯文字链接点不开，要能点就用「复制素材清单」在后台建多图文素材）");
        copyPlain(lines.join("\n").replace(/\n+$/, ""), "回复文案");
    }

    function hjNew() {
        var now = new Date();
        var name = "新合集";
        var c = {
            id: hjUid("hj"),
            name: name,
            keyword: "",
            intro: "",
            sections: [{ id: hjUid("s"), title: "未分类", items: [] }],
            createdAt: today()
        };
        HJ.list.push(c);
        HJ.index = HJ.list.length - 1;
        hjRenderList();
        hjRenderDoc();
        hjTouch();
        setTimeout(function () {
            var el = $("hjName");
            el.focus();
            el.select();
        }, 30);
    }

    function hjDelete() {
        var c = hjCur();
        if (!c) { return; }
        if (!window.confirm("删掉合集「" + (c.name || "未命名") + "」？这只会删整理好的清单，不影响已发表文章。")) { return; }
        HJ.list.splice(HJ.index, 1);
        if (HJ.index >= HJ.list.length) { HJ.index = HJ.list.length - 1; }
        hjRenderList();
        hjRenderDoc();
        hjTouch();
    }

    function hjBind() {
        $("btnHjAdd").addEventListener("click", hjNew);
        $("btnHjDel").addEventListener("click", hjDelete);
        $("btnHjAddSection").addEventListener("click", function () {
            var c = hjCur();
            if (!c) { toast("先新建一个合集", true); return; }
            c.sections = c.sections || [];
            c.sections.push({ id: hjUid("s"), title: "新子栏", items: [] });
            hjRenderDoc();
            hjTouch();
        });
        $("btnHjCopyList").addEventListener("click", hjCopyList);
        $("btnHjCopyText").addEventListener("click", hjCopyText);
        $("hjName").addEventListener("input", function () {
            var c = hjCur();
            if (!c) { return; }
            c.name = $("hjName").value;
            hjRenderList();
            hjTouch();
        });
        $("hjKeyword").addEventListener("input", function () {
            var c = hjCur();
            if (!c) { return; }
            c.keyword = $("hjKeyword").value.trim();
            hjRenderList();
            hjTouch();
        });
        $("hjIntro").addEventListener("input", function () {
            var c = hjCur();
            if (!c) { return; }
            c.intro = $("hjIntro").value;
            hjTouch();
        });
    }

    // 启动顺序写在 11-main.js：所有分片、所有绑定就位后再 boot()。
