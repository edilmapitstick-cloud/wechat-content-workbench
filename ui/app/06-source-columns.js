    // ---------- 栏目：配置驱动分类 ----------
    // 栏目不是代码里的常量：名称、分类依据、匹配规则都在 信源\栏目.json，由宿主读写。
    // 这一片只做三件事：把配置取过来、把左侧"常驻台账"下的导航按配置画出来、给「栏目管理」画页面。
    // 归类本身在宿主（src\Storage\ColumnBook.cs）算：界面上显示 columnKey，不在这里重算一遍，
    // 否则迟早出现"列表说 A 栏、台账写 B 栏"。

    var srcColumns = [];        // 配置里的栏目在前；已停用但台账里还有条目的旧栏目在后（orphan）
    var srcColumnsError = "";
    var columnsPending = null;

    function loadColumns(force) {
        if (columnsPending && !force) { return columnsPending; }
        columnsPending = hostCall("sourceColumns").then(function (res) {
            columnsPending = null;
            srcColumns = (res && res.columns) || [];
            srcColumnsError = (res && res.error) || "";
            if (srcColumnsError) { toast(srcColumnsError, true); }
            if (!srcColumn && srcColumns.length) { srcColumn = srcColumns[0].key; }
            renderColumnNav();
            return srcColumns;
        }).catch(function (e) {
            columnsPending = null;
            toast("栏目读取失败：" + e.message, true);
            return srcColumns;
        });
        return columnsPending;
    }

    function columnDef(key) {
        for (var i = 0; i < srcColumns.length; i++) {
            if (srcColumns[i].key === key) { return srcColumns[i]; }
        }
        return null;
    }

    function columnName(key) {
        var def = columnDef(key);
        if (def) { return def.name; }
        return key || "";
    }

    function renderColumnNav() {
        var box = $("srcLedgerNav");
        if (!box) { return; }
        box.innerHTML = "";
        srcColumns.forEach(function (c) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "src-nav-btn src-nav-sub";
            if (srcView === "ledger" && srcColumn === c.key) { b.className += " is-on"; }
            if (c.orphan) { b.className += " is-off"; }
            b.dataset.view = "ledger";
            b.dataset.column = c.key;
            b.title = c.orphan ? "这一栏已从栏目配置里移除，条目仍保留，可改到别的栏目或导出" : (c.basis || "");
            b.textContent = c.name + (c.orphan ? "（已停用）" : "");
            box.appendChild(b);
        });
        if (!srcColumns.length) {
            var empty = document.createElement("div");
            empty.className = "src-nav-empty";
            empty.textContent = "还没有栏目";
            box.appendChild(empty);
        }
    }

    function matchSummary(c) {
        var m = c.match || {};
        var parts = [];
        if ((m.keywords || []).length) { parts.push("关键词 " + m.keywords.length); }
        if ((m.exclude || []).length) { parts.push("排除 " + m.exclude.length); }
        if ((m.sites || []).length) { parts.push("站点 " + m.sites.length); }
        if ((m.domains || []).length) { parts.push("域名 " + m.domains.length); }
        if ((m.paths || []).length) { parts.push("路径 " + m.paths.length); }
        return parts.length ? parts.join(" · ") : "只按人工指定归类";
    }

    function ledgerCountOf(key) {
        var cols = (ledgerData && ledgerData.columns) || [];
        for (var i = 0; i < cols.length; i++) {
            if (cols[i].key === key) { return (cols[i].items || []).length; }
        }
        return 0;
    }

    function sourceCountOf(key) {
        var n = 0;
        (srcItems || []).forEach(function (it) { if (it.columnKey === key) { n++; } });
        return n;
    }

    function renderColumns() {
        clearMetrics();
        addLabel("栏目 " + srcColumns.filter(function (c) { return !c.orphan; }).length + " 个 · 分类依据和匹配规则都在 信源\\栏目.json");
        if (srcColumnsError) {
            addLabel("读配置时有问题：" + srcColumnsError, true);
        }
        var bar = document.createElement("div");
        bar.className = "col-toolbar";
        var add = document.createElement("button");
        add.type = "button";
        add.className = "src-btn";
        add.textContent = "新增栏目";
        add.addEventListener("click", function () { editColumn(-1); });
        bar.appendChild(add);
        var hint = document.createElement("span");
        hint.className = "col-toolbar-hint";
        hint.textContent = "归类是显示时的判断，不改写每日记录；删栏目之前会检查台账里还有没有条目。";
        bar.appendChild(hint);
        $("srcFeed").appendChild(bar);
        // 漏斗跟着栏目一起看：这里回答"哪一栏真的写出了稿"，而不是"哪一栏线索多"
        appendFunnel();

        srcColumns.forEach(function (c, i) {
            var card = document.createElement("div");
            card.className = "col-card" + (c.orphan ? " is-off" : "");
            var head = document.createElement("div");
            head.className = "col-card-head";
            var name = document.createElement("span");
            name.className = "col-card-name";
            name.textContent = c.name;
            head.appendChild(name);
            var key = document.createElement("span");
            key.className = "col-card-key";
            key.textContent = c.key;
            head.appendChild(key);
            if (c.orphan) {
                var off = document.createElement("span");
                off.className = "col-card-badge";
                off.textContent = "已停用";
                head.appendChild(off);
            }
            card.appendChild(head);

            var basis = document.createElement("div");
            basis.className = "col-card-basis";
            basis.textContent = c.basis || "（还没写分类依据。写一句「什么样的东西属于这一栏」，以后自己回看、让 AI 归类都靠它）";
            card.appendChild(basis);

            var meta = document.createElement("div");
            meta.className = "col-card-meta";
            meta.textContent = "规则：" + matchSummary(c) + "　台账 " + ledgerCountOf(c.key) + " 条" +
                (c.orphan ? "" : "　近 " + srcDays + " 天线索 " + sourceCountOf(c.key) + " 条");
            card.appendChild(meta);

            var actions = document.createElement("div");
            actions.className = "col-card-actions";
            var edit = document.createElement("button");
            edit.type = "button";
            edit.className = "btn ghost";
            edit.textContent = c.orphan ? "恢复为可写栏目" : "编辑";
            edit.addEventListener("click", function () { editColumn(i); });
            actions.appendChild(edit);
            var open = document.createElement("button");
            open.type = "button";
            open.className = "btn ghost";
            open.textContent = "看台账";
            open.addEventListener("click", function () {
                srcView = "ledger";
                srcColumn = c.key;
                renderColumnNav();
                renderFeed();
            });
            actions.appendChild(open);
            card.appendChild(actions);
            $("srcFeed").appendChild(card);
        });
    }

    function splitList(text) {
        return String(text || "").split(/[\n,，、;；]+/).map(function (s) { return s.trim(); })
            .filter(function (s, i, arr) { return s && arr.indexOf(s) === i; });
    }

    function editColumn(index) {
        var isNew = index < 0;
        var col = isNew
            ? { key: "", name: "", order: (srcColumns.length + 1) * 10, basis: "", match: { keywords: [], exclude: [], sites: [], domains: [], paths: [] } }
            : srcColumns[index];
        if (!col) { return; }
        var m = col.match || {};
        var body = document.createElement("div");
        body.className = "col-form";
        body.innerHTML =
            '<label class="col-field"><span>栏目名称</span><input type="text" data-role="name" maxlength="20" placeholder="例如：公积金"></label>' +
            '<label class="col-field"><span>key</span><input type="text" data-role="key" maxlength="24" placeholder="小写字母开头，例如 housing_fund"' + (isNew ? "" : " readonly") + '></label>' +
            '<label class="col-field"><span>排序</span><input type="number" data-role="order" step="10" min="0"></label>' +
            '<label class="col-field col-field-wide"><span>分类依据</span><textarea data-role="basis" rows="2" maxlength="400" placeholder="一句话：什么样的东西属于这一栏"></textarea></label>' +
            '<label class="col-field col-field-wide"><span>关键词（命中即加分，每行一个或用逗号分隔）</span><textarea data-role="keywords" rows="3"></textarea></label>' +
            '<label class="col-field col-field-wide"><span>排除词（命中就不算这一栏）</span><textarea data-role="exclude" rows="2"></textarea></label>' +
            '<label class="col-field col-field-wide"><span>站点（发布者名称包含这些字，例如：深圳市住房和建设局）</span><textarea data-role="sites" rows="2"></textarea></label>' +
            '<label class="col-field col-field-wide"><span>域名（例如 sz.gov.cn，含子域）</span><textarea data-role="domains" rows="2"></textarea></label>' +
            '<label class="col-field col-field-wide"><span>路径（网址里包含这些片段，例如 /zfxxgk/）</span><textarea data-role="paths" rows="2"></textarea></label>';
        var q = function (role) { return body.querySelector('[data-role="' + role + '"]'); };
        q("name").value = col.name || "";
        q("key").value = col.key || "";
        q("order").value = String(col.order === undefined ? (index + 1) * 10 : col.order);
        q("basis").value = col.basis || "";
        q("keywords").value = (m.keywords || []).join("\n");
        q("exclude").value = (m.exclude || []).join("\n");
        q("sites").value = (m.sites || []).join("\n");
        q("domains").value = (m.domains || []).join("\n");
        q("paths").value = (m.paths || []).join("\n");

        var buttons = [
            { label: "取消", action: function (close) { close(); } },
            {
                label: "保存", kind: "primary", action: function (close) {
                    var next = {
                        key: q("key").value.trim() || columnKeyOf(q("name").value, index),
                        name: q("name").value.trim(),
                        order: parseInt(q("order").value, 10) || 0,
                        basis: q("basis").value.trim(),
                        match: {
                            keywords: splitList(q("keywords").value),
                            exclude: splitList(q("exclude").value),
                            sites: splitList(q("sites").value),
                            domains: splitList(q("domains").value),
                            paths: splitList(q("paths").value)
                        }
                    };
                    if (!next.name) { toast("栏目名称不能为空", true); return; }
                    var list = srcColumns.filter(function (c) { return !c.orphan; }).map(function (c) {
                        return { key: c.key, name: c.name, order: c.order, basis: c.basis || "", match: c.match || {} };
                    });
                    if (isNew) { list.push(next); }
                    else {
                        var target = col.key;
                        var hit = false;
                        list = list.map(function (c) { if (c.key === target) { hit = true; return next; } return c; });
                        if (!hit) { list.push(next); }
                    }
                    close();
                    saveColumns(list);
                }
            }
        ];
        openModal({
            title: isNew ? "新增栏目" : ("编辑栏目 · " + col.name),
            className: "col-modal",
            body: body,
            buttons: buttons
        });
    }

    // 没填 key 时按名称生成一个：只用于新栏目，不能有中文和空格
    function columnKeyOf(name, index) {
        var ascii = String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
        if (ascii && /^[a-z]/.test(ascii)) { return ascii.slice(0, 24); }
        return "col" + (index + 1) + "_" + Date.now().toString(36).slice(-4);
    }

    function saveColumns(list) {
        hostCall("sourceColumnsSave", { columns: list }).then(function (res) {
            srcColumns = (res && res.columns) || srcColumns;
            if (res && res.ledger) { ledgerData = res.ledger; }
            if (!columnDef(srcColumn) && srcColumns.length) { srcColumn = srcColumns[0].key; }
            renderColumnNav();
            toast((res && res.message) || "栏目已保存");
            renderFeed();
        }).catch(function (e) {
            toast(e.message, true);
        });
    }
