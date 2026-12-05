    // ---------- 维护、首启引导、来源归因 ----------
    // 三件事放一片，因为它们都不是"写作"本身：
    //   · 维护：备份、导出、数据格式、日志目录——不常点，但出事时必须有；
    //   · 首启：空库里给一条能走通的路，而不是一张空白日历；
    //   · 来源归因：线索 → 存稿 → 定档，回答"哪个栏目真的写出了东西"。
    // 所有落盘都在宿主（Backup / DataFormat / SourceToDraft），这里只管点与显示。

    function fmtBytes(n) {
        n = Number(n || 0);
        if (n >= 1048576) { return (n / 1048576).toFixed(1) + " MB"; }
        if (n >= 1024) { return Math.round(n / 1024) + " KB"; }
        return n + " B";
    }

    // ---------- 维护弹窗 ----------
    function openMaintenance() {
        var html = ''
            + '<div class="maint">'
            + '  <section class="maint-block">'
            + '    <div class="maint-title">备份</div>'
            + '    <p class="maint-note">把 <b>数据\\</b> 和 <b>信源\\</b> 打成一份 zip，放在安装目录的 <b>备份\\</b> 里，只保留最近 10 份。</p>'
            + '    <div class="maint-row">'
            + '      <button type="button" class="btn primary sm" id="maintBackup">立即备份</button>'
            + '      <button type="button" class="btn soft sm" data-open="backup">打开备份目录</button>'
            + '      <span class="maint-hint" id="maintBackupMsg"></span>'
            + '    </div>'
            + '    <div class="maint-list" id="maintList">读取备份列表…</div>'
            + '  </section>'
            + '  <section class="maint-block">'
            + '    <div class="maint-title">导出当前稿件</div>'
            + '    <p class="maint-note">导成 md，只含标题、摘要、正文和来源。要带样式粘进公众号，请用顶栏「复制排版」。</p>'
            + '    <div class="maint-row">'
            + '      <button type="button" class="btn soft sm" id="maintExport">导出为 md</button>'
            + '      <button type="button" class="btn soft sm" data-open="export">打开导出目录</button>'
            + '      <span class="maint-hint" id="maintExportMsg"></span>'
            + '    </div>'
            + '  </section>'
            + '  <section class="maint-block">'
            + '    <div class="maint-title">数据格式</div>'
            + '    <div class="maint-format" id="maintFormat">读取中…</div>'
            + '  </section>'
            + '  <section class="maint-block">'
            + '    <div class="maint-title">体检</div>'
            + '    <p class="maint-note">目录能不能写、数据能不能解析、密钥能不能解、多久没备份、最近有没有崩——一次看完，不合格的给结论和下一步。</p>'
            + '    <div class="maint-row">'
            + '      <button type="button" class="btn soft sm" id="maintDiagnose">运行体检</button>'
            + '      <span class="maint-hint" id="maintDiagMsg"></span>'
            + '    </div>'
            + '    <div class="maint-list" id="maintDiagList"></div>'
            + '  </section>'
            + '  <section class="maint-block">'
            + '    <div class="maint-title">本机目录</div>'
            + '    <div class="maint-row">'
            + '      <button type="button" class="btn soft sm" data-open="data">数据目录</button>'
            + '      <button type="button" class="btn soft sm" data-open="log">崩溃日志</button>'
            + '    </div>'
            + '    <p class="maint-note">程序闪退会往「崩溃日志」里写一份带版本和时间的文件；下次启动会在界面上说明一句。</p>'
            + '  </section>'
            + '</div>';
        openModal({
            title: "维护与数据",
            html: html,
            bodyClass: "field-modal",
            buttons: [{ label: "关闭", action: function (close) { close(); } }],
            onOpen: function (root) {
                root.querySelector("#maintBackup").addEventListener("click", function () {
                    var btn = root.querySelector("#maintBackup");
                    btn.disabled = true;
                    hostCall("backupCreate", {}, 120000).then(function (res) {
                        root.querySelector("#maintBackupMsg").textContent = res.message || "已备份";
                        toast(res.message || "已备份");
                        loadBackupList(root);
                    }).catch(function (e) {
                        root.querySelector("#maintBackupMsg").textContent = e.message;
                        toast("备份失败：" + e.message, true);
                    }).then(function () { btn.disabled = false; });
                });
                root.querySelector("#maintExport").addEventListener("click", function () {
                    hostCall("exportDraft").then(function (res) {
                        root.querySelector("#maintExportMsg").textContent = res.name;
                        toast(res.message || "已导出");
                    }).catch(function (e) { toast("导出失败：" + e.message, true); });
                });
                Array.prototype.forEach.call(root.querySelectorAll("[data-open]"), function (b) {
                    b.addEventListener("click", function () {
                        hostCall("openFolder", { kind: b.getAttribute("data-open") })
                            .catch(function (e) { toast(e.message, true); });
                    });
                });
                root.querySelector("#maintDiagnose").addEventListener("click", function () {
                    var btn = root.querySelector("#maintDiagnose");
                    var box = root.querySelector("#maintDiagList");
                    btn.disabled = true;
                    box.textContent = "检查中…";
                    hostCall("diagnose", {}, 60000).then(function (res) {
                        renderDiagnosis(root, res);
                    }).catch(function (e) {
                        box.textContent = "体检失败：" + e.message;
                    }).then(function () { btn.disabled = false; });
                });
                loadBackupList(root);
                hostCall("dataFormat").then(function (res) {
                    var box = root.querySelector("#maintFormat");
                    box.innerHTML = "";
                    var line = document.createElement("div");
                    line.className = "maint-format-line";
                    line.textContent = "格式版本 v" + (res.dataFormat || res.current) + "（程序支持 v" + res.current + "）"
                        + (res.upgraded ? " · 这次启动已升级" : "");
                    box.appendChild(line);
                    if (res.error) {
                        var warn = document.createElement("div");
                        warn.className = "maint-format-line is-warn";
                        warn.textContent = res.error;
                        box.appendChild(warn);
                    }
                    var hist = res.history || [];
                    if (hist.length) {
                        var last = hist[hist.length - 1];
                        var h = document.createElement("div");
                        h.className = "maint-format-line is-sub";
                        h.textContent = "最近一次迁移：" + last.at + " · v" + last.from + " → v" + last.to + " · " + (last.note || "");
                        box.appendChild(h);
                    } else {
                        var e = document.createElement("div");
                        e.className = "maint-format-line is-sub";
                        e.textContent = "还没有迁移记录。";
                        box.appendChild(e);
                    }
                }).catch(function (e) {
                    root.querySelector("#maintFormat").textContent = "读取失败：" + e.message;
                });
            }
        });
    }

    // 体检结果：先给人看的结论，再逐条明细。错误在前、警告在后，正常的折叠成一行。
    function renderDiagnosis(root, res) {
        var box = root.querySelector("#maintDiagList");
        var msg = root.querySelector("#maintDiagMsg");
        box.innerHTML = "";
        var problems = res.problems || [];
        var bad = problems.filter(function (p) { return p.level === "error"; });
        if (msg) {
            msg.textContent = res.ok
                ? (problems.length ? "可以动手，但有 " + problems.length + " 条要留意" : "一切正常")
                : (bad.length + " 条会挡住使用");
            msg.className = "maint-hint" + (res.ok ? "" : " is-warn");
        }
        problems.forEach(function (p) {
            var row = document.createElement("div");
            row.className = "maint-file" + (p.level === "error" ? " is-warn" : "");
            var text = document.createElement("span");
            text.className = "maint-file-name";
            text.textContent = p.text;
            var hint = document.createElement("span");
            hint.className = "maint-file-meta";
            hint.textContent = (p.code || "") + (p.hint ? " · " + p.hint : "");
            row.appendChild(text);
            row.appendChild(hint);
            box.appendChild(row);
        });
        var checks = res.checks || [];
        var fine = 0;
        checks.forEach(function (c) { if (c.level === "info") { fine++; } });
        var line = document.createElement("div");
        line.className = "maint-hint";
        line.textContent = "其余 " + fine + " 项正常" + (res.version ? "（程序 " + res.version + "）" : "");
        box.appendChild(line);
    }

    function loadBackupList(root) {
        var box = root.querySelector("#maintList");
        if (!box) { return; }
        hostCall("backupList").then(function (res) {
            box.innerHTML = "";
            var items = res.items || [];
            if (!items.length) {
                box.textContent = "还没有备份。第一次点「立即备份」会建一份。";
                return;
            }
            items.slice(0, 6).forEach(function (it) {
                var row = document.createElement("div");
                row.className = "maint-file";
                var name = document.createElement("span");
                name.className = "maint-file-name";
                name.textContent = it.name;
                var meta = document.createElement("span");
                meta.className = "maint-file-meta";
                meta.textContent = it.at + " · " + fmtBytes(it.size);
                row.appendChild(name);
                row.appendChild(meta);
                box.appendChild(row);
            });
            if (items.length > 6) {
                var more = document.createElement("div");
                more.className = "maint-hint";
                more.textContent = "还有 " + (items.length - 6) + " 份，去备份目录看。";
                box.appendChild(more);
            }
        }).catch(function (e) { box.textContent = "读取失败：" + e.message; });
    }

    // ---------- 首启引导 ----------
    function maybeShowWelcome() {
        if (!S.ready) { return; }
        var seen = "";
        try { seen = localStorage.getItem("wb.welcome") || ""; } catch (e) { seen = "1"; }
        if (seen === "1") { return; }
        var empty = (!S.dates || !S.dates.length) && (!S.stash || !S.stash.count);
        try { localStorage.setItem("wb.welcome", "1"); } catch (e) { }
        if (!empty) { return; }
        var html = ''
            + '<div class="welcome">'
            + '  <p class="welcome-lead">日历还是空的。这个工具每天做的事就三件：</p>'
            + '  <ol class="welcome-steps">'
            + '    <li><b>写</b>　左边选日期或存稿箱，新建一篇，正文直接写在编辑区。</li>'
            + '    <li><b>排</b>　配图、图注、小程序从右侧组件插入；文末模板一次配好，每篇自动带。</li>'
            + '    <li><b>发</b>　「复制排版」粘进公众号后台；填了 AppID/AppSecret 也可以直接存草稿。</li>'
            + '  </ol>'
            + '  <p class="welcome-note">可以先载入一篇示例，照着改；也可以从空白开始。示例随时能删。</p>'
            + '</div>';
        openModal({
            title: "先走一遍流程",
            html: html,
            buttons: [
                {
                    label: "先自己写", action: function (close) {
                        close();
                        firstDraft();
                    }
                },
                {
                    label: "载入示例", kind: "primary", action: function (close) {
                        close();
                        hostCall("seedDemo").then(function (res) {
                            applyState(res);
                            toast(res.message || "已载入示例");
                        }).catch(function (e) { toast("载入失败：" + e.message, true); });
                    }
                }
            ]
        });
    }

    /// 空库里"自己写第一篇"：没有日期就先建今天的，再新建一篇。
    function firstDraft() {
        if (S.dates && S.dates.length) { addDraft("article"); return; }
        hostCall("addDate", { date: today(), payload: null }).then(function (res) {
            applyState(res);
            addDraft("article");
        }).catch(function (e) { toast(e.message, true); });
    }

    // ---------- 来源归因 ----------
    /// 把选中的信源线索开成一篇存稿：标题、来源、栏目带过去，正文留空。
    function toDraftFromSelected() {
        var it = srcSelected;
        if (!it) { toast("先选一条消息", true); return; }
        if (it.kind === "site") { toast("这是站点，不是一条线索", true); return; }
        var item = {
            id: it.key || it.url || "",
            title: it.title || "",
            url: it.url || "",
            site: it.publisher || (it.site && it.site.name) || "",
            columnKey: it.columnKey || "",
            columnName: it.columnKey ? columnName(it.columnKey) : (it.column || ""),
            excerpt: it.excerpt || it.note || ""
        };
        // 当前这篇可能还没保存：先让编辑区把内容交出来，再切走
        collectSafely().then(function (payload) {
            return hostCall("draftFromSource", { item: item, payload: payload });
        }).then(function (res) {
            setMode("work");
            applyState(res);
            toast(res.message || "已开成存稿");
        }).catch(function (e) { toast("开稿失败：" + e.message, true); });
    }

    /// 栏目管理页顶上的漏斗：线索开出来的稿，按栏目数"开稿 / 定档 / 还在存稿"。
    function appendFunnel() {
        var box = document.createElement("div");
        box.className = "funnel";
        box.innerHTML = '<div class="funnel-head">来源漏斗<span>线索 → 开稿 → 定档</span></div><div class="funnel-body">读取中…</div>';
        $("srcFeed").appendChild(box);
        hostCall("originStats").then(function (res) {
            var body = box.querySelector(".funnel-body");
            body.innerHTML = "";
            var items = (res.items || []).filter(function (it) { return (it.total || 0) > 0; });
            if (!items.length) {
                body.innerHTML = '<p class="funnel-empty">还没有从信源开的稿。在信源里选一条，点右侧「用它开稿」，这里就会出现每个栏目的开稿与定档数。</p>';
                return;
            }
            var table = document.createElement("div");
            table.className = "funnel-table";
            var head = document.createElement("div");
            head.className = "funnel-row is-head";
            head.innerHTML = "<span>栏目</span><span>开稿</span><span>已定档</span><span>存稿中</span>";
            table.appendChild(head);
            items.forEach(function (it) {
                var row = document.createElement("div");
                row.className = "funnel-row";
                row.innerHTML = "<span>" + esc(it.name) + "</span><span>" + (it.total || 0) + "</span><span>" +
                    (it.dated || 0) + "</span><span>" + (it.stash || 0) + "</span>";
                table.appendChild(row);
            });
            body.appendChild(table);
            var foot = document.createElement("p");
            foot.className = "funnel-foot";
            foot.textContent = "共 " + (res.total || 0) + " 篇稿件，其中 " + (res.traced || 0) + " 篇来自信源。没有「已发」这一档：工作台不代发，也拿不到发送回执。";
            body.appendChild(foot);
        }).catch(function (e) {
            box.querySelector(".funnel-body").textContent = "读取失败：" + e.message;
        });
    }

    /// 编辑器顶部的来源条：从信源开的稿，始终能看见"这篇是从哪来的"。
    function renderOriginBar() {
        var box = els && els.originBar;
        if (!box) { return; }
        var origin = S.draft && S.draft.origin;
        if (!origin) { box.hidden = true; box.innerHTML = ""; return; }
        box.hidden = false;
        box.innerHTML = '<span class="origin-tag">来源</span><span class="origin-main">' +
            esc(origin.columnName || "未分类") + " · " + esc(origin.site || "信源") + "</span>" +
            (origin.url ? '<a class="origin-link" href="#" data-url="' + attrEsc(origin.url) + '">打开原文</a>' : "");
    }
