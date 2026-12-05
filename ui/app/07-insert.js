    // ---------- 插入组件：小程序 / 文章内链 / 图注 / 表格 / 后台组件 ----------
    // 公众号只认它自己的组件：小程序能用官方标签，其余（视频号、音频、地理位置、商品、投票）
    // 只能回后台点一次。这里统一做成「正文里看得见的占位块 + 发布清单」。
    var widgetCounter = 0;

    function newWidgetId() {
        widgetCounter += 1;
        return "w" + new Date().getTime().toString(36) + widgetCounter;
    }

    function attrEsc(value) {
        return String(value == null ? "" : value)
            .replace(/&/g, "&amp;").replace(/"/g, "&quot;")
            .replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }

    var WIDGET_TYPES = {
        "mp-card": { label: "小程序", short: "小程序卡片", tip: "带标题和封面的卡片，点一下直接进小程序。" },
        "mp-text": { label: "小程序", short: "小程序文字链接", tip: "一句可点的文字，适合「点这里报名」这类引导。" },
        "mp-image": { label: "小程序", short: "小程序图片跳转", tip: "点图片进小程序，适合海报、入口图。" },
        "link-article": { label: "内链", short: "公众号文章内链", tip: "只能链公众号文章。订阅号不支持正文外链，外部页面请改用小程序。" },
        "caption": { label: "图注", short: "图注", tip: "给选中的图片加一行来源小字，贴着图走。" },
        "table": { label: "表格", short: "表格", tip: "公众号对表格的支持不稳定，粘贴后请自己看一眼。" },
        "video-channel": { label: "视频号", short: "视频号", tip: "视频号只能回公众号后台插入，粘贴带不过去。" },
        "audio": { label: "音频", short: "音频", tip: "音频只能回公众号后台插入。" },
        "location": { label: "位置", short: "地理位置", tip: "地理位置卡片只能回公众号后台插入。" },
        "shop": { label: "商品", short: "商品", tip: "商品卡片需要开通微信小店，只能在后台插入。" },
        "vote": { label: "投票", short: "投票", tip: "投票只能在公众号后台插入。" }
    };

    function readFields(root, fields) {
        var out = {};
        fields.forEach(function (f) {
            var el = root.querySelector('[data-key="' + f.key + '"]');
            out[f.key] = el ? String(el.value || "").trim() : "";
        });
        return out;
    }

    function showFieldForm(options) {
        var fields = options.fields || [];
        var html = "";
        if (options.tip) { html += '<p class="hint">' + esc(options.tip) + "</p>"; }
        html += '<div class="field-form">';
        fields.forEach(function (f) {
            html += '<label class="field-row"><span>' + esc(f.label) + "</span>";
            if (f.type === "select") {
                html += '<select data-key="' + attrEsc(f.key) + '">';
                (f.options || []).forEach(function (o) {
                    html += '<option value="' + attrEsc(o.value) + '"' + (o.value === f.value ? " selected" : "") + ">" + esc(o.label) + "</option>";
                });
                html += "</select>";
            } else if (f.type === "date") {
                html += '<input type="date" data-key="' + attrEsc(f.key) + '" value="' + attrEsc(f.value || "") + '">';
            } else if (f.type === "textarea") {
                html += '<textarea data-key="' + attrEsc(f.key) + '" rows="3" placeholder="' + attrEsc(f.placeholder || "") + '">' + esc(f.value || "") + "</textarea>";
            } else {
                html += '<input type="text" data-key="' + attrEsc(f.key) + '" value="' + attrEsc(f.value || "") +
                    '" placeholder="' + attrEsc(f.placeholder || "") + '" spellcheck="false" autocomplete="off">';
            }
            html += "</label>";
            if (f.note) { html += '<p class="field-note">' + esc(f.note) + "</p>"; }
        });
        html += "</div>";
        var modalRef = openModal({
            title: options.title,
            html: html,
            bodyClass: "field-modal",
            buttons: [
                { label: "取消", action: function (close) { close(); } },
                {
                    label: options.okLabel || "插入", kind: "primary", action: function (close) {
                        var values = readFields(modalRef.root, fields);
                        var keep = options.onSubmit(values, close);
                        if (keep !== false) { close(); }
                    }
                }
            ],
            onOpen: function (root) {
                var first = root.querySelector(".field-form input, .field-form textarea");
                if (first) { first.focus(); }
            }
        });
    }

    function insertWidget(html, message) {
        return frameCall("insert", [html]).then(function () {
            markDirty();
            setStatus(message || "已插入");
            toast(message || "已插入");
            if (!$("pubPane").hidden) { refreshPublish(); }
            return true;
        }).catch(function (e) { toast(e.message, true); return false; });
    }

    function lastWidgetDefaults(kind) {
        var key = "wb.widget." + kind;
        try {
            var raw = window.localStorage.getItem(key);
            return raw ? JSON.parse(raw) : {};
        } catch (e) { return {}; }
    }

    function rememberWidgetDefaults(kind, values) {
        try { window.localStorage.setItem("wb.widget." + kind, JSON.stringify(values)); } catch (e) { }
    }

    function showWidgetChooser() {
        var keys = ["mp-card", "mp-text", "mp-image", "video-channel", "audio", "location", "shop", "vote", "link-article", "caption", "table"];
        var html = '<div class="widget-grid">';
        keys.forEach(function (k) {
            html += '<button type="button" class="widget-pick" data-kind="' + k + '"><b>' + esc(WIDGET_TYPES[k].short) +
                "</b><span>" + esc(WIDGET_TYPES[k].tip) + "</span></button>";
        });
        html += "</div>";
        var modalRef = openModal({
            title: "插入组件",
            html: html,
            buttons: [{ label: "关闭", action: function (close) { close(); } }],
            onOpen: function (root, close) {
                Array.prototype.forEach.call(root.querySelectorAll(".widget-pick"), function (btn) {
                    btn.addEventListener("click", function () {
                        close();
                        showWidgetForm(btn.getAttribute("data-kind"));
                    });
                });
            }
        });
        return modalRef;
    }

    function showWidgetForm(kind) {
        if (kind === "link-article") { showArticleLinkForm(); return; }
        if (kind === "caption") { showCaptionForm(); return; }
        if (kind === "table") { showTableForm(); return; }
        var last = lastWidgetDefaults(kind);
        if (kind.indexOf("mp-") === 0) {
            var mpFields = [
                { key: "appid", label: "小程序 AppID", value: last.appid || "", placeholder: "wx 开头的那串", note: "不知道 AppID：在后台「小程序 → 小程序管理」里能看到，也可以直接在小程序资料页查。" },
                { key: "path", label: "页面路径", value: last.path || "", placeholder: "pages/index/index", note: "后台插入时也是填这个，清单里可以一键复制。" }
            ];
            if (kind === "mp-card") {
                mpFields.push({ key: "title", label: "卡片标题", value: "", placeholder: "比如「报价查询」" });
                mpFields.push({ key: "image", label: "封面图地址（选填）", value: "", placeholder: "https://…（公众号素材库里的图片地址）" });
            }
            if (kind === "mp-text") {
                mpFields.push({ key: "text", label: "链接文字", value: "点这里进入小程序", placeholder: "展示给读者的那行字" });
            }
            if (kind === "mp-image") {
                mpFields.unshift({ key: "image", label: "图片地址", value: "", placeholder: "https://…" });
            }
            showFieldForm({
                title: WIDGET_TYPES[kind].short,
                tip: "粘贴到公众号时，这段会换成微信的小程序标签；后台若没认出来，按「发布清单」在原位置插一次就行。",
                fields: mpFields,
                okLabel: "插入",
                onSubmit: function (v) {
                    if (!v.appid) { toast("先填小程序 AppID", true); return false; }
                    if (!v.path) { toast("先填页面路径", true); return false; }
                    rememberWidgetDefaults(kind, { appid: v.appid, path: v.path });
                    var html;
                    if (kind === "mp-card") { html = buildMpCard(v); }
                    else if (kind === "mp-text") { html = buildMpText(v); }
                    else { html = buildMpImage(v); }
                    insertWidget(html, "已插入" + WIDGET_TYPES[kind].short);
                }
            });
            return;
        }
        showFieldForm({
            title: WIDGET_TYPES[kind].short,
            tip: WIDGET_TYPES[kind].tip + " 这里只放占位块，发布时按清单回后台插入。",
            fields: [{ key: "name", label: "名称 / 说明", value: last.name || "", placeholder: "比如「视频号：避坑指南」" }],
            okLabel: "插入",
            onSubmit: function (v) {
                if (!v.name) { toast("先填名称", true); return false; }
                rememberWidgetDefaults(kind, { name: v.name });
                insertWidget(buildPlaceholder(kind, v.name), "已插入" + WIDGET_TYPES[kind].short + "占位");
            }
        });
    }

    function showArticleLinkForm() {
        showFieldForm({
            title: "公众号文章内链",
            tip: "只支持公众号文章链接（https://mp.weixin.qq.com/s/…）。订阅号正文不能放外部链接，外部页面请用小程序或放到「阅读原文」。",
            fields: [
                { key: "url", label: "文章链接", value: "", placeholder: "https://mp.weixin.qq.com/s/…" },
                { key: "text", label: "显示文字", value: "", placeholder: "比如「上一篇：装修噪音怎么办」" }
            ],
            okLabel: "插入",
            onSubmit: function (v) {
                if (!/^https?:\/\/mp\.weixin\.qq\.com\/s/i.test(v.url)) { toast("只能填公众号文章链接（mp.weixin.qq.com/s/…）", true); return false; }
                if (!v.text) { toast("先填显示文字", true); return false; }
                insertWidget(buildArticleLink(v), "已插入文章内链");
            }
        });
    }

    function showCaptionForm() {
        frameCall("captionContext").then(function (ctx) {
            ctx = ctx || {};
            if (!ctx.has) {
                toast("先点一下要配图注的那张图，再插入图注", true);
                return;
            }
            var current = String(ctx.text || "");
            var prefixes = ["截图来源：", "信息来源：", "图片说明："];
            var matched = "";
            for (var i = 0; i < prefixes.length; i++) {
                if (current.indexOf(prefixes[i]) === 0) { matched = prefixes[i]; break; }
            }
            var rest = matched ? current.slice(matched.length) : current;
            var fieldOptions = prefixes.map(function (p) { return { value: p, label: p }; });
            fieldOptions.push({ value: "", label: "不加前缀" });
            showFieldForm({
                title: current ? "改图注" : "图注",
                tip: "图注就是图片下面那行灰色小字，第 " + ctx.index + " 张（共 " + ctx.total + " 张正文图）。粘贴到公众号原样保留。" +
                    (current ? "清空内容再确认就是删掉这条图注。" : ""),
                fields: [
                    { key: "prefix", label: "前缀", type: "select", value: current ? matched : "截图来源：", options: fieldOptions },
                    { key: "text", label: "图注内容", value: rest, placeholder: "某品牌官网" }
                ],
                okLabel: current ? "保存" : "插入",
                onSubmit: function (v) {
                    if (!v.text && !current) { toast("先填图注内容", true); return false; }
                    var full = v.text ? (v.prefix || "") + v.text : "";
                    frameCall("captionSet", [full]).then(function (r) {
                        r = r || {};
                        if (!r.ok) { toast(r.reason || "图注没插上", true); return; }
                        markDirty();
                        if (r.removed) { toast("已删掉第 " + r.index + " 张图的图注"); }
                        else if (r.updated) { toast("已改第 " + r.index + " 张图的图注"); }
                        else { toast("已给第 " + r.index + " 张图加图注"); }
                    }).catch(function (e) { toast(e.message, true); });
                }
            });
        }).catch(function (e) { toast(e.message, true); });
    }

    function showTableForm() {
        showFieldForm({
            title: "表格",
            tip: "生成可编辑的表格骨架。公众号对表格支持不稳定，粘过去请看一眼；散架的话改用图片表格。",
            fields: [
                { key: "rows", label: "行数（含表头）", value: "3", placeholder: "3" },
                { key: "cols", label: "列数", value: "2", placeholder: "2" }
            ],
            okLabel: "插入",
            onSubmit: function (v) {
                var rows = parseInt(v.rows, 10), cols = parseInt(v.cols, 10);
                if (!(rows >= 2 && rows <= 20) || !(cols >= 2 && cols <= 6)) { toast("行数 2–20、列数 2–6", true); return false; }
                insertWidget(buildTable(rows, cols), "已插入表格");
            }
        });
    }

    function buildMpCard(v) {
        var id = newWidgetId();
        var cover = v.image ? '<img src="' + attrEsc(v.image) + '" alt="" style="width:56px;height:56px;flex:none;object-fit:cover;border-radius:4px;background:#F3F5F9;">' : "";
        return '<section data-wb-widget="mp-card" data-wb-id="' + id +
            '" data-miniprogram-appid="' + attrEsc(v.appid) + '" data-miniprogram-path="' + attrEsc(v.path) +
            '" data-miniprogram-title="' + attrEsc(v.title) + '" data-miniprogram-imageurl="' + attrEsc(v.image) +
            '" style="margin:18px 0;padding:12px 14px;border:1px solid #E4E7EC;border-radius:8px;background:#FFFFFF;box-sizing:border-box;">' +
            '<section style="display:flex;align-items:center;gap:12px;">' +
            '<section style="min-width:0;flex:1;">' +
            '<p style="margin:0 0 3px;font-size:15px;line-height:1.5;color:#1A1A1A;">' + attrEsc(v.title || "小程序卡片") + "</p>" +
            '<p style="margin:0;font-size:12px;line-height:1.4;color:#8A8F99;">小程序</p>' +
            "</section>" + cover + "</section></section>";
    }

    function buildMpText(v) {
        var id = newWidgetId();
        return '<a data-wb-widget="mp-text" data-wb-id="' + id +
            '" data-miniprogram-appid="' + attrEsc(v.appid) + '" data-miniprogram-path="' + attrEsc(v.path) +
            '" href="" style="color:#576B95;text-decoration:underline;text-underline-offset:3px;">' +
            attrEsc(v.text || "点这里进入小程序") + "</a>";
    }

    function buildMpImage(v) {
        var id = newWidgetId();
        return '<a data-wb-widget="mp-image" data-wb-id="' + id +
            '" data-miniprogram-appid="' + attrEsc(v.appid) + '" data-miniprogram-path="' + attrEsc(v.path) +
            '" href="" style="display:block;">' +
            '<img src="' + attrEsc(v.image) + '" alt="" style="max-width:100%;height:auto;"></a>';
    }

    function buildArticleLink(v) {
        return '<p style="margin:0 0 12px;font-size:15px;line-height:2;letter-spacing:1px;color:#333333;">' +
            '<a href="' + attrEsc(v.url) + '" style="color:#576B95;text-decoration:underline;text-underline-offset:3px;">' +
            attrEsc(v.text) + "</a></p>";
    }

    // 图注的 HTML 只由编辑区生成（贴着那张图的附属段落），这里不再重复一份模板。

    function buildTable(rows, cols) {
        var id = newWidgetId();
        var cell = "border:1px solid #DDE3EA;padding:8px 10px;font-size:14px;line-height:1.7;color:#333333;vertical-align:top;";
        var head = "background:#F3F6FA;font-weight:600;";
        var html = '<table data-wb-widget="table" data-wb-id="' + id +
            '" style="width:100%;border-collapse:collapse;margin:18px 0;table-layout:fixed;"><tbody>';
        for (var r = 0; r < rows; r++) {
            html += "<tr>";
            for (var c = 0; c < cols; c++) {
                html += "<td style=\"" + cell + (r === 0 ? head : "") + "\">" + (r === 0 ? "标题" : "内容") + "</td>";
            }
            html += "</tr>";
        }
        return html + "</tbody></table>";
    }

    function buildPlaceholder(kind, name) {
        var id = newWidgetId();
        return '<section data-wb-widget="' + kind + '" data-wb-id="' + id + '" data-wb-name="' + attrEsc(name) +
            '" style="margin:18px 0;padding:12px 14px;border:1px dashed #C6D2DE;border-radius:8px;background:#F7F9FC;box-sizing:border-box;">' +
            '<p style="margin:0;font-size:13px;line-height:1.6;color:#5A6774;">【发布时在公众号后台插入】' +
            esc(WIDGET_TYPES[kind].short) + "：" + attrEsc(name) + "</p></section>";
    }

