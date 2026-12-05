    // ---------- 弹窗 ----------
    var activeModal = null;

    function openModal(options) {
        els.modalLayer.hidden = false;
        els.modalLayer.innerHTML = "";
        var root = document.createElement("div");
        root.className = "modal" + (options.className ? " " + options.className : "");
        var head = document.createElement("div");
        head.className = "modal-head";
        head.innerHTML = '<h3>' + esc(options.title || "") + '</h3>';
        var closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "icon-btn";
        closeBtn.textContent = "×";
        head.appendChild(closeBtn);

        var body = document.createElement("div");
        body.className = "modal-body";
        if (options.bodyClass) { body.className += " " + options.bodyClass; }
        if (options.html) { body.innerHTML = options.html; }
        if (options.body) { body.appendChild(options.body); }

        var foot = document.createElement("div");
        foot.className = "modal-foot";
        (options.buttons || []).forEach(function (spec) {
            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn" + (spec.kind ? " " + spec.kind : "ghost");
            btn.textContent = spec.label;
            if (spec.left) { btn.className += " left"; }
            btn.addEventListener("click", function () { spec.action(close); });
            foot.appendChild(btn);
        });

        root.appendChild(head);
        root.appendChild(body);
        if (foot.childNodes.length) { root.appendChild(foot); }
        els.modalLayer.appendChild(root);

        function close() {
            els.modalLayer.hidden = true;
            els.modalLayer.innerHTML = "";
            if (activeModal && activeModal.close === close) { activeModal = null; }
            if (options.onClose) { options.onClose(); }
        }
        closeBtn.addEventListener("click", function () { close(); if (options.onCancel) { options.onCancel(); } });
        els.modalLayer.onclick = function (event) { if (event.target === els.modalLayer) { close(); if (options.onCancel) { options.onCancel(); } } };
        if (options.onOpen) { options.onOpen(root, close); }
        activeModal = { close: close, onCancel: options.onCancel };
        return { root: root, body: body, close: close };
    }

    function confirmDialog(title, message, okLabel) {
        return new Promise(function (resolve) {
            var settled = false;
            var settle = function (value) {
                if (settled) { return; }
                settled = true;
                resolve(value);
            };
            openModal({
                title: title,
                html: '<p class="hint">' + esc(message) + '</p>',
                onCancel: function () { settle(false); },
                buttons: [
                    { label: "取消", action: function (close) { close(); settle(false); } },
                    {
                        label: okLabel || "确定", kind: "primary", action: function (close) {
                            close(); settle(true);
                        }
                    }
                ]
            });
        });
    }

    var previewArticleNavigation = Promise.resolve();

    function openPreview(title, docHtml, allowWechatArticles) {
        // 预览是塞进 srcdoc 的，相对路径会按界面目录解析，先把本机图换成虚拟主机地址
        docHtml = String(docHtml || "").replace(/(<img\b[^>]*?\bsrc\s*=\s*")图片\//gi, "$1" + IMG_HOST);
        var articlePane, articleBody, articleStatus, articleSize;
        var articleOpen = false;
        var articleRequest = 0;
        var m = openModal({
            title: title,
            className: "preview-modal",
            bodyClass: "preview-body",
            onClose: closeArticlePane,
            buttons: [{ label: "关闭", action: function (close) { close(); } }]
        });
        var bar = document.createElement("div");
        bar.className = "preview-bar";
        bar.innerHTML = '<span>窄屏手机 360px</span><span style="flex:1"></span><span>缩放</span>';
        var zoom = document.createElement("select");
        ["100", "125", "150", "200"].forEach(function (z) {
            var op = document.createElement("option");
            op.value = z; op.textContent = z + "%";
            zoom.appendChild(op);
        });
        bar.appendChild(zoom);
        var stage = document.createElement("div");
        stage.className = "preview-stage";
        var columns = document.createElement("div");
        columns.className = "preview-columns";
        columns.appendChild(stage);
        var frame = document.createElement("iframe");
        frame.className = "preview-frame";
        frame.addEventListener("load", function () {
            if (!frame.contentDocument) { return; }
            frame.contentDocument.addEventListener("click", function (event) {
                var link = event.target.closest && event.target.closest("a[href]");
                if (!link || event.defaultPrevented) { return; }
                var href = link.getAttribute("href") || "";
                if (!/^https?:\/\//i.test(href) && !/^\/\//.test(href)) { return; }
                event.preventDefault();
                var url = href.indexOf("//") === 0 ? "https:" + href : href;
                var isArticle = /^https:\/\/mp\.weixin\.qq\.com\/s[\?\/]/i.test(url);
                if (isArticle && allowWechatArticles) { openArticlePane(url); return; }
                // 预览是塞在框里的，外站普遍禁止被嵌入，一律交给系统浏览器打开
                hostCall("openExternal", { url: url }).catch(function (e) { toast(e.message, true); });
            });
        });
        if (allowWechatArticles) {
            articlePane = document.createElement("aside");
            articlePane.className = "preview-article-pane";
            articlePane.hidden = true;
            articlePane.innerHTML = '<div class="preview-article-bar"><span role="status">公众号原文</span>' +
                '<button type="button" class="icon-btn" aria-label="收起原文">×</button></div>' +
                '<div class="preview-article-browser"></div>';
            articleStatus = articlePane.querySelector('[role="status"]');
            articleBody = articlePane.querySelector(".preview-article-browser");
            articlePane.querySelector("button").addEventListener("click", closeArticlePane);
            columns.appendChild(articlePane);
        }
        frame.srcdoc = docHtml;
        stage.appendChild(frame);
        m.body.appendChild(bar);
        m.body.appendChild(columns);
        zoom.addEventListener("change", function () {
            frame.style.zoom = String(Number(zoom.value) / 100);
        });

        function articleRect() {
            var r = articleBody.getBoundingClientRect();
            return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
        }

        function openArticlePane(url) {
            var request = ++articleRequest;
            articleOpen = true;
            articleStatus.textContent = "正在打开公众号原文…";
            articlePane.hidden = false;
            m.root.classList.add("with-linked-article");
            if (!articleSize) {
                articleSize = new ResizeObserver(function () {
                    if (articleOpen) hostCall("sourceSiteRect", articleRect()).catch(function () { });
                });
                articleSize.observe(articleBody);
            }
            previewArticleNavigation = previewArticleNavigation.then(function () {
                if (!articleOpen || request !== articleRequest) { return; }
                var rect = articleRect();
                rect.site = "公众号后台";
                rect.url = url;
                rect.timeout = 35000;
                return hostCall("sourceSiteOpen", rect, 45000).then(function (page) {
                    if (request === articleRequest) articleStatus.textContent = page.title || "公众号原文";
                }).catch(function (e) {
                    if (request === articleRequest) articleStatus.textContent = "打开失败：" + e.message;
                });
            });
        }

        function closeArticlePane() {
            if (!articleOpen) { return; }
            articleOpen = false;
            articleRequest++;
            articleSize.disconnect();
            articleSize = null;
            articlePane.hidden = true;
            m.root.classList.remove("with-linked-article");
            hostCall("sourceSiteClose").catch(function () { });
        }
    }

    // ---------- 右键菜单 ----------
    function showMenu(event, items) {
        els.menu.innerHTML = "";
        items.forEach(function (item) {
            var b = document.createElement("button");
            b.type = "button";
            b.textContent = item.label;
            if (item.danger) { b.className = "danger"; }
            b.addEventListener("click", function () { hideMenu(); item.action(); });
            els.menu.appendChild(b);
        });
        els.menu.hidden = false;
        var width = 160, height = items.length * 32 + 12;
        var x = Math.min(event.clientX, window.innerWidth - width - 8);
        var y = Math.min(event.clientY, window.innerHeight - height - 8);
        els.menu.style.left = x + "px";
        els.menu.style.top = y + "px";
    }

    function hideMenu() { els.menu.hidden = true; }

    document.addEventListener("mousedown", function (event) {
        if (!els.menu.hidden && !els.menu.contains(event.target)) { hideMenu(); }
    });
    window.addEventListener("blur", hideMenu);
    window.addEventListener("resize", hideMenu);

    // ---------- 关闭 ----------
    function beforeClose(request) {
        collectEditor().then(function (payload) {
            return hostCall("closeCommit", { request: request, payload: payload });
        }).catch(function (e) {
            if (hasUnappliedNotes()) { toast(e.message, true); }
            return hostCall("closeAbort", { request: request });
        }).catch(function () {
            toast("关闭前保存未完成，窗口保持打开。", true);
        });
    }

