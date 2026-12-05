    // ---------- 发布清单 ----------
    var pubItems = [];

    function pubAnchorOf(node, root) {
        var walk = node;
        while (walk && walk !== root) {
            var prev = walk.previousElementSibling;
            while (prev) {
                var text = String(prev.textContent || "").replace(/\s+/g, " ").trim();
                if (text) { return text.length > 26 ? "…" + text.slice(-26) : text; }
                prev = prev.previousElementSibling;
            }
            walk = walk.parentNode;
        }
        return "";
    }

    function collectPubItems(html) {
        var doc = new DOMParser().parseFromString('<div id="wb-pub-root">' + (html || "") + "</div>", "text/html");
        var root = doc.getElementById("wb-pub-root");
        if (!root) { return []; }
        var out = [];
        var nodes = root.querySelectorAll("[data-wb-widget]");
        for (var i = 0; i < nodes.length; i++) {
            var node = nodes[i];
            var type = node.getAttribute("data-wb-widget") || "";
            if (type === "caption" || type === "table") { continue; }
            var spec = WIDGET_TYPES[type];
            if (!spec) { continue; }
            var params = [];
            if (type.indexOf("mp-") === 0) {
                params.push(["AppID", node.getAttribute("data-miniprogram-appid") || ""]);
                params.push(["路径", node.getAttribute("data-miniprogram-path") || ""]);
                var words = node.getAttribute("data-miniprogram-title") || String(node.textContent || "").trim();
                params.push(["文案", words]);
            } else {
                params.push(["名称", node.getAttribute("data-wb-name") || String(node.textContent || "").trim()]);
            }
            out.push({
                id: node.getAttribute("data-wb-id") || ("x" + i),
                type: type,
                label: spec.label,
                short: spec.short,
                anchor: pubAnchorOf(node, root),
                params: params,
                done: node.getAttribute("data-wb-done") === "1"
            });
        }
        return out;
    }

    function publishCopyValue(item) {
        if (item.type.indexOf("mp-") === 0) {
            var path = "", appid = "";
            item.params.forEach(function (p) {
                if (p[0] === "路径") { path = p[1]; }
                if (p[0] === "AppID") { appid = p[1]; }
            });
            return path || appid;
        }
        var name = "";
        item.params.forEach(function (p) { if (p[0] === "名称") { name = p[1]; } });
        return name;
    }

    function renderPublish() {
        var list = $("pubList");
        if (!list) { return; }
        list.innerHTML = "";
        var pending = pubItems.filter(function (it) { return !it.done; }).length;
        $("pubEmpty").hidden = pubItems.length > 0;
        var head = document.getElementById("pubHelp");
        if (head) {
            head.textContent = pubItems.length
                ? "这篇有 " + pubItems.length + " 处要在后台插入，还剩 " + pending + " 处没勾。复制正文后按顺序插，插完勾上，状态跟着稿件保存。"
                : "复制正文后，按这里的顺序在公众号后台插入这些组件；插完勾上，状态会跟着稿件保存。";
        }
        pubItems.forEach(function (item) {
            var el = document.createElement("div");
            el.className = "pub-item" + (item.done ? " is-done" : "");
            var params = item.params.map(function (p) {
                return "<em>" + esc(p[0]) + "</em>" + esc(p[1] || "（空）");
            }).join("<br>");
            el.innerHTML = '<div class="pub-top"><span class="pub-type">' + esc(item.label) + "</span>" +
                '<span class="pub-anchor" title="' + attrEsc(item.anchor) + '">' +
                (item.anchor ? "在「" + esc(item.anchor) + "」之后" : "在正文靠前的位置") + "</span></div>" +
                '<div class="pub-params">' + params + "</div>" +
                '<div class="pub-actions"><button type="button" data-act="copy">' +
                (item.type.indexOf("mp-") === 0 ? "复制路径" : "复制名称") + "</button>" +
                '<label class="pub-check"><input type="checkbox" data-act="done"' + (item.done ? " checked" : "") + ">已插好</label></div>";
            el.querySelector('[data-act="copy"]').addEventListener("click", function () {
                var value = publishCopyValue(item);
                if (!value) { toast("这条没有可复制的参数", true); return; }
                copyPlain(value, "已复制" + (item.type.indexOf("mp-") === 0 ? "路径" : "名称"));
            });
            el.querySelector('[data-act="done"]').addEventListener("change", function (event) {
                var done = !!event.target.checked;
                frameCall("widgetDone", [item.id, done]).then(function (changed) {
                    if (!changed) { toast("这个组件已经不在正文里了，刷新一下清单", true); refreshPublish(); return; }
                    markDirty();
                    item.done = done;
                    renderPublish();
                }).catch(function (e) { toast(e.message, true); });
            });
            list.appendChild(el);
        });
    }

    function refreshPublish() {
        if (!S.draft || S.draft.kind === "card") { pubItems = []; renderPublish(); return Promise.resolve(); }
        return frameCall("state").then(function (state) {
            pubItems = collectPubItems(state.html);
            renderPublish();
        }).catch(function (e) { toast(e.message, true); });
    }

    function showPublish() {
        if (currentMode !== "work") { toast("发布清单只在工作台视图里用", true); return; }
        if (!$("pubPane").hidden) { refreshPublish(); return; }
        closeNotesPane();
        closeLibrary();
        closeFavorites();
        $("pubPane").hidden = false;
        $("main").classList.add("with-pub");
        els.tools.querySelector('[data-tool="publish"]').setAttribute("aria-expanded", "true");
        refreshPublish();
    }

    function closePubPane() {
        if ($("pubPane").hidden) { return; }
        $("pubPane").hidden = true;
        $("main").classList.remove("with-pub");
        els.tools.querySelector('[data-tool="publish"]').setAttribute("aria-expanded", "false");
    }

    function publishPlainText() {
        if (!pubItems.length) { return "（这篇没有要在后台插入的组件）"; }
        var lines = ["发布清单：" + (els.title.value || "未命名")];
        pubItems.forEach(function (item, i) {
            lines.push((i + 1) + ". " + item.short + "｜" + (item.anchor ? "在「" + item.anchor + "」之后" : "正文靠前") +
                "｜" + item.params.map(function (p) { return p[0] + "：" + (p[1] || "空"); }).join("；") +
                (item.done ? "｜已插好" : ""));
        });
        return lines.join("\n");
    }

    // ---------- 检查 ----------
    function showCheck() {
        if (!S.draft) { return; }
        frameCall("state").then(function (state) {
            var title = els.title.value.trim();
            var summary = els.summary.value.trim();
            var text = String(state.text || "");
            var doc = new DOMParser().parseFromString('<div id="wb-check-root">' + (state.html || "") + "</div>", "text/html");
            var root = doc.getElementById("wb-check-root") || doc.body;
            var rows = [];

            if (!title) { rows.push(["bad", "标题", "还没写标题。"]); }
            else if (title.length > 64) { rows.push(["bad", "标题", "标题 " + title.length + " 字，超过 64 字上限。"]); }
            else { rows.push(["ok", "标题", title.length + " 字，没超 64 字。"]); }

            if (!summary) { rows.push(["warn", "摘要", "摘要空着，微信会自动抓正文前 54 字当摘要。"]); }
            else if (summary.length > 120) { rows.push(["bad", "摘要", "摘要 " + summary.length + " 字，超过 120 字。"]); }
            else { rows.push(["ok", "摘要", summary.length + " 字，符合要求。"]); }

            var chars = text.replace(/\s/g, "").length;
            rows.push(chars > 40000 ? ["warn", "正文", "正文约 " + chars + " 字，接近 5 万字的上限，留意后台提示。"]
                : ["ok", "正文", "正文约 " + chars + " 字。"]);

            var blanks = 0;
            var blocks = root.querySelectorAll("p");
            for (var i = 1; i < blocks.length; i++) {
                var cur = String(blocks[i].textContent || "").replace(/[\s\u00a0]/g, "");
                var prev = String(blocks[i - 1].textContent || "").replace(/[\s\u00a0]/g, "");
                if (!cur && !prev) { blanks += 1; }
            }
            if (blanks > 0) { rows.push(["warn", "空行", "有 " + blanks + " 处连续空段，手机上会显得很空，建议删一段。"]); }
            else { rows.push(["ok", "空行", "没有连续空段。"]); }

            // 图注按「图的附属段落」看：每张正文图后面紧挨着的那段灰字才算它的图注，
            // 不数总数——总数相等也可能全配错了图。
            var OPENER_IMG = "18b9836f43dfbad6e4a7a3579311bf7d";
            function blockInDom(node) {
                var walk = node;
                while (walk && walk !== root) {
                    if (/^(P|DIV|SECTION|FIGURE|BLOCKQUOTE|LI|H[1-6])$/i.test(walk.tagName)) { return walk; }
                    walk = walk.parentNode;
                }
                return null;
            }
            function captionOf(img) {
                var block = blockInDom(img) || img;
                var next = block.nextElementSibling;
                return (next && next.getAttribute && next.getAttribute("data-wb-widget") === "caption") ? next : null;
            }
            var bodyImgs = Array.prototype.slice.call(root.querySelectorAll("img")).filter(function (im) {
                return String(im.getAttribute("src") || "").indexOf(OPENER_IMG) < 0;
            });
            var caps = root.querySelectorAll('[data-wb-widget="caption"]');
            var missing = [];
            bodyImgs.forEach(function (im, idx) {
                if (captionOf(im)) { return; }
                var anchor = pubAnchorOf(im, root);
                missing.push("第 " + (idx + 1) + " 张" + (anchor ? "（在「" + anchor + "」之后）" : ""));
            });
            var loose = [];
            for (var c = 0; c < caps.length; c++) {
                var prev = caps[c].previousElementSibling;
                var prevImg = prev && (prev.tagName === "IMG" ? prev : (prev.querySelector ? prev.querySelector("img") : null));
                if (!prevImg) { loose.push(c + 1); }
            }
            if (missing.length) {
                rows.push(["warn", "图注", missing.slice(0, 3).join("、") +
                    (missing.length > 3 ? " 等，" : "，") + "共 " + missing.length + " 张没图注。点一下那张图，从组件里插图注；来源类记得写「截图来源」。"]);
            } else if (bodyImgs.length) {
                rows.push(["ok", "图注", bodyImgs.length + " 张正文图都配了图注。"]);
            } else {
                rows.push(["ok", "图注", "这篇没有正文图。"]);
            }
            if (loose.length) {
                rows.push(["warn", "图注", "第 " + loose.join("、") + " 条图注上面没有图片，成了孤立小字，删掉或挪回图下面。"]);
            }

            var mp = root.querySelectorAll('[data-wb-widget^="mp-"]');
            var mpBad = 0;
            for (var k = 0; k < mp.length; k++) {
                if (!mp[k].getAttribute("data-miniprogram-appid") || !mp[k].getAttribute("data-miniprogram-path")) { mpBad += 1; }
            }
            if (mpBad) { rows.push(["bad", "小程序", mpBad + " 处小程序组件缺 AppID 或路径。"]); }
            else if (mp.length) { rows.push(["ok", "小程序", mp.length + " 处小程序组件参数齐全。"]); }

            var links = root.querySelectorAll("a[href]");
            var ext = 0, inner = 0;
            for (var j = 0; j < links.length; j++) {
                var href = links[j].getAttribute("href") || "";
                if (!href || href === "#" || href.indexOf("data-miniprogram") >= 0) { continue; }
                if (/^https?:\/\/mp\.weixin\.qq\.com\/s/i.test(href)) { inner += 1; }
                else if (/^https?:/i.test(href)) { ext += 1; }
            }
            if (ext) { rows.push(["warn", "链接", "有 " + ext + " 个外部链接。订阅号正文不支持外链，粘贴过去会打不开，建议改成小程序或放到「阅读原文」。"]); }
            else if (inner) { rows.push(["ok", "链接", inner + " 个公众号文章内链。"]); }
            else { rows.push(["ok", "链接", "没有正文链接。"]); }

            // 封面：公众号草稿必须有封面；本机图只有「存草稿」能自动上传，复制排版带不走
            var cover = String((S.draft && S.draft.cover) || "");
            if (!cover) { rows.push(["bad", "封面", "还没选封面。草稿接口不接无封面的稿，后台也不给发。"]); }
            else if (/^https?:/i.test(cover)) { rows.push(["ok", "封面", "用的是网络图片，复制排版和存草稿都能带上。"]); }
            else { rows.push(["warn", "封面", "是放在本机图片目录里的图。复制排版粘不到后台，要走「存草稿」自动上传。"]); }

            // 本机正文图：这是"复制排版"最容易被忽略的边界——粘过去是一片空白，而不是报错
            var localImgs = bodyImgs.filter(function (im) {
                var src = String(im.getAttribute("src") || "");
                return src && !/^https?:/i.test(src) && !/^data:/i.test(src) && src.indexOf("mmbiz.qpic.cn") < 0;
            }).length;
            if (localImgs) { rows.push(["warn", "图片", "有 " + localImgs + " 张正文图是本机文件。复制排版粘到后台会变成空白图，只有「存草稿」会自动上传。"]); }

            var fullText = String(state.text || "");
            var hasFooter = (state.html || "").indexOf("data-wechat-profile=") >= 0
                || fullText.indexOf("长按识别下面对应的二维码") >= 0
                || fullText.split(/\r?\n/).some(function (line) { return line.trim() === "有用就收藏～"; });
            if (!hasFooter) { rows.push(["warn", "文末", "正文里没有固定文末。右键「固定文末」可以插入；也可以确认这篇本来就不需要。"]); }
            else { rows.push(["ok", "文末", "已带固定文末。"]); }

            var origin = S.draft && S.draft.origin;
            if (origin) {
                rows.push(["ok", "来源", (origin.columnName || "未分类") + " · " + (origin.site || "信源")
                    + (origin.url ? "（原文链接在正文上方）" : "")]);
            }

            var tables = root.querySelectorAll('[data-wb-widget="table"]').length;
            if (tables) { rows.push(["warn", "表格", tables + " 个表格，粘贴到后台后确认没散架。"]); }

            var pending = collectPubItems(state.html).filter(function (it) { return !it.done; }).length;
            if (pending) { rows.push(["warn", "清单", "还有 " + pending + " 处组件没在后台插好（看「发布清单」）。"]); }

            var html = '<div class="check-list">';
            rows.forEach(function (r) {
                html += '<div class="check-row"><span class="check-badge ' + r[0] + '">' +
                    (r[0] === "ok" ? "通过" : (r[0] === "bad" ? "要改" : "注意")) + "</span>" +
                    '<span class="check-text"><b>' + esc(r[1]) + "</b>：" + esc(r[2]) + "</span></div>";
            });
            html += "</div>";
            openModal({
                title: "发布前检查",
                html: html,
                buttons: [{ label: "知道了", action: function (close) { close(); } }]
            });
        }).catch(function (e) { toast(e.message, true); });
    }

    function copyPlain(text, label) {
        return hostCall("copyPlain", { text: text }).then(function (res) {
            setStatus(res.message || ("已复制" + (label || "")));
            toast(res.message || ("已复制" + (label || "")));
        }).catch(function (e) { toast(e.message, true); });
    }

    // ---------- 存草稿（公众号接口直连） ----------
    function draftFields() {
        return [
            { key: "appid", label: "AppID", value: "", placeholder: "后台「设置与开发 → 基本配置」里的 AppID" },
            { key: "secret", label: "AppSecret", value: "", placeholder: "已保存过就留空" },
            { key: "title", label: "标题", value: els.title.value.trim(), placeholder: "64 字以内" },
            { key: "author", label: "作者", value: "", placeholder: "可不填" },
            { key: "digest", label: "摘要", type: "textarea", value: els.summary.value.trim(), placeholder: "120 字以内，留空则微信自动抓正文" },
            { key: "cover", label: "封面图", value: (S.draft && S.draft.cover) || "", placeholder: "上面选了封面就自动带上；也可以填图片地址或本机路径" },
            { key: "comment", label: "留言", type: "select", value: "1", options: [
                { value: "1", label: "允许留言" },
                { value: "0", label: "关闭留言" }
            ] },
            { key: "fansOnly", label: "谁能留言", type: "select", value: "0", options: [
                { value: "0", label: "所有人" },
                { value: "1", label: "仅关注者" }
            ] }
        ];
    }

    function renderDraftFields(fields) {
        var html = '<div class="field-form">';
        fields.forEach(function (f) {
            html += '<label class="field-row"><span>' + esc(f.label) + "</span>";
            if (f.type === "select") {
                html += '<select data-key="' + attrEsc(f.key) + '">';
                (f.options || []).forEach(function (o) {
                    html += '<option value="' + attrEsc(o.value) + '"' + (o.value === f.value ? " selected" : "") + ">" + esc(o.label) + "</option>";
                });
                html += "</select>";
            } else if (f.type === "textarea") {
                html += '<textarea data-key="' + attrEsc(f.key) + '" rows="2" placeholder="' + attrEsc(f.placeholder || "") + '">' + esc(f.value || "") + "</textarea>";
            } else {
                html += '<input type="text" data-key="' + attrEsc(f.key) + '" value="' + attrEsc(f.value || "") +
                    '" placeholder="' + attrEsc(f.placeholder || "") + '" spellcheck="false" autocomplete="off">';
            }
            html += "</label>";
        });
        html += "</div>";
        return html;
    }

    function showDraftForm() {
        if (!S.draft) { return; }
        var fields = draftFields();
        var html = '<p class="hint">这是绕过粘贴的直连方案：把当前正文（含图片）直接写成公众号草稿，后台草稿箱里点开就能预览发送。前提是后台「设置与开发 → 基本配置」里已经把本机出口 IP 加进白名单，AppSecret 只存本机 公众号配置.json。</p>'
            + renderDraftFields(fields)
            + '<p class="hint" data-role="result">还没检测接口。</p>';
        var modal = null;
        modal = openModal({
            title: "存到公众号草稿箱",
            html: html,
            bodyClass: "field-modal",
            buttons: [
                { label: "取消", action: function (close) { close(); } },
                {
                    label: "看草稿箱", action: function (close) {
                        var root = modal.root;
                        var v = readFields(root, fields);
                        setResult(root, "读取草稿列表…");
                        hostCall("wxSaveConfig", { appid: v.appid, secret: v.secret })
                            .then(function () { return hostCall("wxDrafts", { offset: 0, count: 10 }, 60000); })
                            .then(function (res) {
                                var items = (res.items || []).map(function (it) { return "· " + it.title; });
                                setResult(root, "草稿箱共 " + res.total + " 篇" + (items.length ? "：\n" + items.join("\n") : "，现在是空的。"));
                            })
                            .catch(function (e) { setResult(root, e.message, true); });
                    }
                },
                {
                    label: "检测接口", action: function (close) {
                        var root = modal.root;
                        var v = readFields(root, fields);
                        setResult(root, "正在取 access_token…");
                        hostCall("wxSaveConfig", { appid: v.appid, secret: v.secret })
                            .then(function () { return hostCall("wxCheck", {}, 60000); })
                            .then(function (res) { setResult(root, res.message); })
                            .catch(function (e) { setResult(root, e.message, true); });
                    }
                },
                {
                    label: "存草稿", kind: "primary", action: function (close) {
                        var root = modal.root;
                        var v = readFields(root, fields);
                        if (!v.title) { toast("标题是空的", true); return; }
                        if (!v.cover) { toast("先填封面图", true); return; }
                        setResult(root, "准备中…");
                        hostCall("wxSaveConfig", { appid: v.appid, secret: v.secret })
                            .then(function () { return frameCall("state"); })
                            .then(function (st) {
                                return hostCall("wxDraft", {
                                    appid: v.appid, secret: v.secret, title: v.title, author: v.author,
                                    digest: v.digest, cover: v.cover, html: st.html,
                                    comment: v.comment === "1", fansOnly: v.fansOnly === "1"
                                }, 300000);
                            })
                            .then(function (res) {
                                var warn = (res.warnings && res.warnings.length) ? "\n" + res.warnings.join("\n") : "";
                                setResult(root, res.message + warn);
                                toast("已存到公众号草稿箱");
                            })
                            .catch(function (e) { setResult(root, e.message, true); });
                    }
                }
            ],
            onOpen: function (root) {
                frameCall("state").then(function (st) {
                    var first = String(st.html || "").match(/<img[^>]+src="([^"]+)"/i);
                    var cover = root.querySelector('[data-key="cover"]');
                    if (first && cover && !cover.value) { cover.value = first[1]; }
                }).catch(function () { });
                hostCall("wxConfig").then(function (cfg) {
                    var appid = root.querySelector('[data-key="appid"]');
                    var secret = root.querySelector('[data-key="secret"]');
                    if (appid && cfg.appid) { appid.value = cfg.appid; }
                    if (secret && cfg.hasSecret) { secret.placeholder = "已保存（尾号 " + cfg.secretTail + "），留空则沿用"; }
                }).catch(function () { });
            }
        });
        return modal;
    }

    function setResult(root, text, error) {
        var el = root.querySelector('[data-role="result"]');
        if (!el) { return; }
        el.textContent = text;
        el.className = "hint" + (error ? " hint-error" : "");
    }

    $("btnPubClose").addEventListener("click", closePubPane);
    $("btnPubRefresh").addEventListener("click", function () { refreshPublish(); });
    $("btnPubCopy").addEventListener("click", function () { copyPlain(publishPlainText(), "清单"); });


    els.tools.addEventListener("click", function (event) {
        var btn = event.target.closest(".tool");
        if (!btn || btn.disabled) { return; }
        var tool = btn.dataset.tool;
        if (tool === "divider") { insertBlock('<hr style="border:0;border-top:1px solid #ccd9dc;margin:18px 0;">', "已插入分隔线"); }
        else if (tool === "header") { showHeader(); }
        else if (tool === "footer") { showFooter(); }
        else if (tool === "notes") { showNotes(); }
        else if (tool === "widgets") { showWidgetChooser(); }
        else if (tool === "publish") { showPublish(); }
        else if (tool === "check") { showCheck(); }
        else if (tool === "draft") { showDraftForm(); }
        else if (tool === "paste") { pasteRichText(); }
        else if (tool === "format") { showTextFormat(); }
        else if (tool === "undo") {
            frameCall("undo").then(function (changed) { if (changed) { markDirty(); } }).catch(function (e) { toast(e.message, true); });
        }
    });

    els.tools.addEventListener("contextmenu", function (event) {
        var btn = event.target.closest('.tool[data-tool="footer"]');
        if (!btn) { return; }
        event.preventDefault();
        footerMenu(event);
    });

    document.addEventListener("keydown", function (event) {
        if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s") {
            event.preventDefault();
            saveDraft();
            return;
        }
        if (event.ctrlKey && event.key === "F5") {
            event.preventDefault();
            refreshWorkbench();
            return;
        }
        if (event.key === "Escape") {
            hideMenu();
            if (activeModal) {
                var closing = activeModal;
                closing.close();
                if (closing.onCancel) { closing.onCancel(); }
            }
        }
    });

    // ---------- 文章转贴图：宿主只去壳断段，改字在弹窗里做 ----------
    function convertToCard() {
        if (!S.draft) { return; }
        if (S.draft.kind === "card") { toast("这篇已经是贴图稿"); return; }
        collectSafely().then(function (payload) {
            return hostCall("cardPreview", { payload: payload }, 20000);
        }).then(function (res) {
            showCardDialog(res);
        }).catch(function (e) { toast(e.message, true); });
    }

    function showCardDialog(res) {
        var dropped = [];
        if (res.images) { dropped.push("图 " + res.images); }
        if (res.captions) { dropped.push("图注 " + res.captions); }
        if (res.widgets) { dropped.push("组件 " + res.widgets); }
        if (res.tables) { dropped.push("表格 " + res.tables); }
        if (res.headings) { dropped.push("小标题 " + res.headings + " 并到下一段"); }
        var stats = "预计 " + res.paragraphs + " 张 · 最长 " + res.longest + " 字" +
            (res.over ? " · " + res.over + " 段超过 80 字" : "") +
            (dropped.length ? " · " + dropped.join("、") : "");
        var html = '<p class="hint">只做了去壳和断段，句子一个字没改。一段就是一张图，段间空行别留多。</p>' +
            '<label class="field-row"><span>贴图标题</span>' +
            '<input id="cardTitle" type="text" value="' + attrEsc((res.title || "未命名") + "（贴图）") + '" spellcheck="false"></label>' +
            '<p class="card-convert-stats">' + esc(stats) + '</p>' +
            '<textarea id="cardDraftText" class="card-convert-text" spellcheck="false"></textarea>';
        var modal = openModal({
            title: "转成贴图",
            html: html,
            className: "card-convert-modal",
            buttons: [
                { label: "取消", action: function (close) { close(); } },
                {
                    label: "生成贴图稿", kind: "primary", action: function (close) {
                        var title = modal.root.querySelector("#cardTitle").value.trim();
                        var text = modal.root.querySelector("#cardDraftText").value;
                        if (!title) { toast("贴图稿要有标题", true); return; }
                        if (!text.trim()) { toast("贴图文案是空的", true); return; }
                        hostCall("cardCreate", { title: title, text: text, payload: null }, 20000).then(function (state) {
                            applyState(state);
                            toast(state.message || "已生成贴图稿");
                            close();
                        }).catch(function (e) { toast(e.message, true); });
                    }
                }
            ]
        });
        var area = modal.root.querySelector("#cardDraftText");
        area.value = res.text || "";
        area.focus();
    }

    // ---------- 崩溃镜像：有改动就每 15 秒留一份，正常保存后清掉 ----------
    var mirrorTimer = 0;

    function startMirrorAutosave() {
        if (mirrorTimer) { return; }
        mirrorTimer = setInterval(function () {
            if (!S.ready || !S.dirty || !S.draft) { return; }
            collectEditor().then(function (payload) {
                if (!payload) { return; }
                return hostCall("mirrorSave", {
                    payload: payload,
                    date: S.day ? S.day.date : "",
                    kind: S.draft ? S.draft.kind : "article",
                    stash: !!S.stashMode
                }, 6000);
            }).catch(function () { });
        }, 15000);
    }

    function offerMirror(m) {
        openModal({
            title: "发现上次没保存的编辑",
            html: '<p class="hint">' + esc(m.at || "") + ' 正在编辑《' + esc(m.title || "") +
                '》，程序没来得及写回文件。</p><p class="hint">可以先放回编辑区看清楚，再自己决定按不按保存。</p>',
            buttons: [
                { label: "丢弃", action: function (close) { hostCall("mirrorClear").catch(function () { }); close(); } },
                { label: "放回编辑区", kind: "primary", action: function (close) { close(); restoreMirror(m); } }
            ]
        });
    }

    function restoreMirror(m) {
        hostCall("selectByTitle", { date: m.date || "", title: m.title || "", stash: !!m.stash }).then(function (res) {
            applyState(res);
            if (!res.found) { toast("原来的稿件找不到了，镜像还在 编辑镜像.json", true); return; }
            els.title.value = m.title || els.title.value;
            if (m.summary) { els.summary.value = m.summary; fitSummary(); }
            if (m.kind === "card") {
                els.cardText.value = m.text || "";
                markDirty();
            } else {
                frameCall("setHtml", [m.html || ""]).then(function () { markDirty(); }).catch(function (e) { toast(e.message, true); });
            }
            toast("已放回编辑区，确认没问题再按保存");
        }).catch(function (e) { toast(e.message, true); });
    }

