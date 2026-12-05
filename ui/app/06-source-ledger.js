    // ---------- 常驻台账 ----------
    // 台账跟每日线索流是两套东西：这里放"现在是怎么规定的"，按栏目存，一条只有一个现行版，
    // 改一次覆盖一次，历史版本在 信源\台账历史\。
    // 栏目本身来自 信源\栏目.json（见 06-source-columns.js）；这一片只负责把台账画出来。

    var LEDGER_KNOWN = { id: 1, title: 1, date: 1, due: 1, link: 1, note: 1, checked: 1, updated: 1, rev: 1, "修订": 1 };
    var srcColumn = "";
    var ledgerData = null;
    var ledgerPending = null;

    function ledgerColumn(key) {
        var cols = ledgerData && ledgerData.columns;
        if (!cols) { return null; }
        for (var i = 0; i < cols.length; i++) { if (cols[i].key === key) { return cols[i]; } }
        return null;
    }

    function loadLedger(force) {
        if (ledgerPending && !force) { return ledgerPending; }
        ledgerPending = hostCall("sourceLedger").then(function (data) {
            ledgerData = data || null;
            ledgerPending = null;
            return ledgerData;
        }).catch(function (e) {
            ledgerPending = null;
            toast("台账读取失败：" + e.message, true);
            return null;
        });
        return ledgerPending;
    }

    function dayDiff(dateText) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateText || ""))) { return null; }
        var d = new Date(String(dateText) + "T00:00:00");
        var now = new Date();
        var base = new Date(now.getFullYear() + "-" + pad2(now.getMonth() + 1) + "-" + pad2(now.getDate()) + "T00:00:00");
        return Math.round((d - base) / 86400000);
    }

    function dueText(it) {
        var n = dayDiff(it.due);
        if (n === null) { return ""; }
        if (n < 0) { return "截止 " + it.due + "（已过）"; }
        if (n === 0) { return "截止今天 " + it.due; }
        return "截止 " + it.due + "（还剩 " + n + " 天）";
    }

    function newestOf(items) {
        var best = null;
        items.forEach(function (it) {
            var key = String(it.updated || it.checked || "");
            if (!best || key > String(best.updated || best.checked || "")) { best = it; }
        });
        return best;
    }

    function nearestDueOf(items) {
        var best = null, bestN = null;
        items.forEach(function (it) {
            var n = dayDiff(it.due);
            if (n === null || n < 0) { return; }
            if (bestN === null || n < bestN) { bestN = n; best = it; }
        });
        return best;
    }

    // 汇总页最上面一块：每个栏目一行，平时没东西时这页几乎是静止的，扫一眼就知道哪栏变了
    function renderLedgerOverview() {
        if (!ledgerData) {
            loadLedger().then(function () { if (srcView === "all") { renderFeed(); } });
        }
        if (!srcColumns.length) { loadColumns().then(function () { if (srcView === "all") { renderFeed(); } }); }
        var box = document.createElement("div");
        box.className = "ledger-overview";
        var head = document.createElement("div");
        head.className = "ledger-overview-head";
        var fresh = 0;
        var cols = srcColumns.length ? srcColumns : ((ledgerData && ledgerData.columns) || []);
        cols.forEach(function (c) {
            var col = ledgerColumn(c.key);
            (col && col.items || []).forEach(function (it) {
                var n = dayDiff(it.updated);
                if (n !== null && n >= 0 && n <= 7) { fresh++; }
            });
        });
        head.textContent = "常驻台账 · 近 7 天更新 " + fresh + " 条";
        box.appendChild(head);
        cols.forEach(function (c) {
            var col = ledgerColumn(c.key);
            var items = (col && col.items) || [];
            var fresh7 = items.filter(function (it) { var n = dayDiff(it.updated); return n !== null && n >= 0 && n <= 7; }).length;
            var newest = newestOf(items);
            var due = nearestDueOf(items);
            var row = document.createElement("button");
            row.type = "button";
            row.className = "ledger-row" + (fresh7 ? " is-new" : "");
            var state = fresh7 ? ("近 7 天更新 " + fresh7 + " 条") : (items.length ? "无更新" : "空 · 待补");
            var latest = newest ? (newest.title || "") : "还没有条目";
            var dueLine = due ? dueText(due) : "";
            row.innerHTML = '<span class="ledger-row-name">' + esc(c.name + (c.orphan ? "（已停用）" : "")) + '</span>' +
                '<span class="ledger-row-state' + (fresh7 ? " is-new" : "") + '">' + esc(state) + '</span>' +
                '<span class="ledger-row-latest">' + esc(latest) + '</span>' +
                '<span class="ledger-row-due">' + esc(dueLine) + '</span>';
            if (!ledgerData) { row.disabled = true; }
            row.addEventListener("click", function () {
                srcView = "ledger";
                srcColumn = c.key;
                renderColumnNav();
                renderFeed();
            });
            box.appendChild(row);
        });
        $("srcFeed").appendChild(box);
    }

    function ledgerCard(it) {
        var card = document.createElement("div");
        card.className = "ledger-card";
        var dueN = dayDiff(it.due);
        var meta = [];
        if (it.date) { meta.push("生效／开始 " + it.date); }
        if (it.due) { meta.push(dueText(it)); }
        if (it.checked) { meta.push("核对 " + it.checked); }
        if (it.rev) { meta.push("第 " + it.rev + " 版"); }
        var extra = "";
        Object.keys(it).forEach(function (k) {
            if (LEDGER_KNOWN[k]) { return; }
            var v = it[k];
            if (v === null || v === undefined || v === "") { return; }
            extra += '<div class="ledger-field"><span>' + esc(k) + '</span>' + esc(String(v)) + '</div>';
        });
        var revs = it["修订"] || [];
        var lastRev = revs.length ? String(revs[revs.length - 1]) : "";
        card.innerHTML = '<div class="ledger-card-head"><span class="ledger-card-title">' + esc(it.title || "未命名") + '</span>' +
            (dueN !== null && dueN >= 0 && dueN <= 14 ? '<span class="ledger-card-due">' + (dueN === 0 ? "今天截止" : "还剩 " + dueN + " 天") + '</span>' : '') +
            '</div>' +
            '<div class="ledger-card-meta">' + esc(meta.join(" · ")) + '</div>' +
            (it.note ? '<div class="ledger-card-note">' + esc(it.note) + '</div>' : '') +
            extra +
            (lastRev ? '<div class="ledger-card-rev" title="' + esc(revs.join("\n")) + '">' + esc(lastRev) + '</div>' : '');
        if (it.link) {
            var a = document.createElement("button");
            a.type = "button";
            a.className = "ledger-card-link";
            a.textContent = "打开官方页";
            a.addEventListener("click", function () { hostCall("openExternal", { url: it.link }).catch(function () { }); });
            card.appendChild(a);
        }
        return card;
    }

    function renderLedger() {
        var col = ledgerColumn(srcColumn);
        var def = columnDef(srcColumn) || srcColumns[0] || { key: "", name: "常驻台账" };
        var items = (col && col.items) || [];
        if (!ledgerData) { loadLedger().then(function () { if (srcView === "ledger") { renderFeed(); } }); }
        if (!srcColumns.length) { loadColumns().then(function () { if (srcView === "ledger") { renderFeed(); } }); }
        addLabel(def.name + (def.orphan ? "（已停用）" : "") + " · 现行版 " + items.length + " 条 · 核对日期写在每张卡上");
        if (def.basis) { addLabel("这一栏收什么：" + def.basis); }
        if (def.orphan) { addLabel("这栏已从栏目配置里移除，条目只读。要恢复：到「栏目管理」把它加回来（key 用 " + def.key + "）。", true); }
        if (!items.length) {
            addLabel(ledgerData ? "这一栏还没有条目。确认过的官方信息收进来后，写稿时就查这里，不用再翻源。" : "正在读台账…");
            return;
        }
        var sorted = items.slice().sort(function (a, b) {
            var na = dayDiff(a.due), nb = dayDiff(b.due);
            if (na !== null && nb !== null && na >= 0 && nb >= 0 && na !== nb) { return na - nb; }
            return String(b.updated || "").localeCompare(String(a.updated || ""));
        });
        sorted.forEach(function (it) { $("srcFeed").appendChild(ledgerCard(it)); });
    }

    function keyword() { return $("srcSearch").value.trim(); }

    function hitKeyword(it, q) {
        if (!q) { return true; }
        return ((it.title || "") + " " + (it.publisher || "") + " " + (it.note || "") + " " + (it.url || "") + " " + (it.column || "")).indexOf(q) >= 0;
    }

    function quickHit(it) {
        var qk = $("srcQuick").value;
        if (qk === "write") { return stateStyle(it.state).label === "可写" && !isExpired(it); }
        if (qk === "consume") { return /消费|促销|以旧换新|消费券|焕新|家电|补贴|装修|家装|建材|家居/.test((it.title || "") + (it.note || "") + (it.publisher || "")); }
        return true;
    }

    function isExpired(it) {
        return !!confirmedExpiry(it) && it.expires < today();
    }

    function confirmedExpiry(it) {
        return it.deadlineVersion === 1 && !it.deadlineReview && /^\d{4}-\d{2}-\d{2}$/.test(it.expires || "") ? it.expires : "";
    }

    function displayDay(it) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(it.published || "")) { return { key: it.published, inferred: false }; }
        if (/^\d{4}-\d{2}-\d{2}$/.test(it.date || "")) { return { key: it.date, inferred: true }; }
        return { key: "未标日期", inferred: false };
    }

