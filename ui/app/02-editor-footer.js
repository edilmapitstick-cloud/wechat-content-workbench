    // ---------- 正文工具与固定文末 ----------
    // insertBlock 往正文里插图块；固定文末是"文案 + 企微双码"一整块，
    // 预览、编辑、恢复默认都走这一段的流程，编辑时嵌一个和正文同款字号的编辑区。

    // ---------- 正文工具 ----------
    function insertBlock(html, message) {
        frameCall("insert", [html]).then(function () {
            markDirty();
            if (message) { toast(message); }
        }).catch(function (e) { toast(e.message, true); });
    }

    function showFooter() {
        frameCall("state").then(function (state) {
            var html = String(state.html || "");
            var lines = String(state.text || "").split(/\r?\n/);
            if (html.indexOf('data-wechat-profile=') >= 0 ||
                lines.some(function (line) { return line.trim() === "有用就收藏～"; }) ||
                String(state.text || "").indexOf("长按识别下面对应的二维码") >= 0) {
                toast("正文已有文末，请移除旧文末后再插入");
                return null;
            }
            return hostCall("footer").then(function (res) {
                return frameCall("append", [res.html]);
            }).then(function () {
                markDirty();
                toast("已插入固定文末");
            });
        }).catch(function (e) { toast(e.message, true); });
    }

    // 右键「固定文末」：预览、编辑、恢复默认。文末是「文案 + 企微双码」一整块，双码不是可选项。
    function footerMenu(event) {
        showMenu(event, [
            { label: "预览固定文末", action: showFooterPreview },
            { label: "编辑固定文末", action: showFooterEditor },
            { label: "恢复默认文末", action: resetFooter }
        ]);
    }

    function footerDoc(html) {
        return hostCall("preview", { payload: { html: html } }).then(function (doc) {
            // 预览文档按界面目录解析相对路径，本机图换成图床虚拟主机地址
            return String(doc.html || "").replace(/(<img\b[^>]*?\bsrc\s*=\s*")图片\//gi, "$1" + IMG_HOST);
        });
    }

    function showFooterPreview() {
        hostCall("footerLoad").then(function (res) {
            return footerDoc(res.html).then(function (doc) {
                openPreview("固定文末预览", doc);
                if (res.error) { toast(res.error, true); }
            });
        }).catch(function (e) { toast(e.message, true); });
    }

    function resetFooter() {
        confirmDialog("恢复默认文末", "把固定文末恢复成程序默认的一版？自己改过的内容会被覆盖。", "恢复默认").then(function (ok) {
            if (!ok) { return null; }
            return hostCall("footerReset").then(function () { toast("固定文末已恢复默认"); });
        }).catch(function (e) { toast(e.message, true); });
    }

    // 编辑固定文末：直接嵌一个正文编辑区，字号、行距、名片卡片和正文一模一样，改起来就是改正文
    function footerFrame() {
        var frame = document.createElement("iframe");
        frame.className = "footer-frame";
        frame.setAttribute("title", "编辑固定文末");
        frame.src = "editor.html";
        var seq = 0, pending = {}, ready = false, waiters = [];
        function onMessage(event) {
            if (event.source !== frame.contentWindow) { return; }
            var m = event.data;
            if (!m) { return; }
            if (m.event) {
                // 这里只等 ready；dirty/save/refresh 属于正文编辑区，不能转过去
                if (m.event === "ready") {
                    ready = true;
                    var list = waiters; waiters = [];
                    list.forEach(function (fn) { fn(); });
                } else if (m.event === "pastedImage") {
                    // 文末里粘图也照样落盘，别把 base64 写进模板
                    hostCall("saveBodyImage", { data: m.dataUrl, name: m.name || "" }).then(function (res) {
                        return call("insertLocalImage", [res.path]).then(function () {
                            toast("图已存到 图片\\正文\\" + (res.day || "") + "\\");
                        });
                    }).catch(function (e) { toast("图没存进图片文件夹（" + e.message + "）", true); });
                }
                return;
            }
            var waiter = pending[m.id];
            if (!waiter) { return; }
            delete pending[m.id];
            if (m.ok) { waiter.resolve(m.result); } else { waiter.reject(new Error(m.error || "编辑区操作失败")); }
        }
        window.addEventListener("message", onMessage);
        function call(cmd, args) {
            return new Promise(function (resolve, reject) {
                function send() {
                    var id = "ff" + (++seq);
                    var timer = setTimeout(function () {
                        if (pending[id]) { delete pending[id]; reject(new Error("编辑区没有响应，请稍后再试。")); }
                    }, 10000);
                    pending[id] = {
                        resolve: function (v) { clearTimeout(timer); resolve(v); },
                        reject: function (e) { clearTimeout(timer); reject(e); }
                    };
                    frame.contentWindow.postMessage({ id: id, cmd: cmd, args: args || [] }, "*");
                }
                if (ready) { send(); return; }
                waiters.push(send);
                setTimeout(function () { if (!ready) { reject(new Error("编辑区加载超时，请重新打开工作台。")); } }, 10000);
            });
        }
        function dispose() { window.removeEventListener("message", onMessage); }
        return { frame: frame, call: call, dispose: dispose };
    }

    function showFooterEditor() {
        hostCall("footerLoad").then(function (res) {
            var wrap = document.createElement("div");
            wrap.className = "footer-edit";
            var hint = document.createElement("p");
            hint.className = "hint";
            hint.textContent = "整块都能改：文案、公众号名片、企微双码、版权说明都在这。二维码是图片，删了就没了，想复原点「恢复默认」。换码就替换 图片\\企微二维码\\ 里的文件。";
            wrap.appendChild(hint);
            var box = footerFrame();
            wrap.appendChild(box.frame);
            var note = document.createElement("p");
            note.className = "hint";
            if (res.error) { note.textContent = res.error; }
            wrap.appendChild(note);

            box.call("setHtml", [res.html || ""]).catch(function (e) { note.textContent = e.message; });

            return openModal({
                title: "编辑固定文末",
                className: "footer-modal",
                body: wrap,
                onClose: function () { box.dispose(); },
                buttons: [
                    {
                        label: "恢复默认", left: true, action: function () {
                            hostCall("footerDefault").then(function (r) {
                                return box.call("setHtml", [r.html || ""]);
                            }).then(function () {
                                note.textContent = "";
                                toast("已填回默认文末，点保存才生效");
                            }).catch(function (e) { toast(e.message, true); });
                        }
                    },
                    { label: "取消", action: function (close) { close(); } },
                    {
                        label: "保存", kind: "primary", action: function (close) {
                            box.call("html").then(function (html) {
                                return hostCall("footerSave", { html: html });
                            }).then(function (saved) {
                                close();
                                if (String(saved.html || "").indexOf("图片/企微二维码/") < 0) {
                                    toast("固定文末已保存，但里面没有企微二维码图了", true);
                                    return;
                                }
                                toast("固定文末已保存，点「固定文末」插入");
                            }).catch(function (e) { toast(e.message, true); });
                        }
                    }
                ]
            });
        }).catch(function (e) { toast(e.message, true); });
    }

    function showHeader() {
        hostCall("headerHtml").then(function (res) {
            return frameCall("state").then(function (state) {
                if (String(state.html || "").indexOf("18b9836f43dfbad6e4a7a3579311bf7d") >= 0) {
                    toast("正文已经有固定开头图了");
                    return null;
                }
                return frameCall("prepend", [res.html]).then(function () {
                    markDirty();
                    toast("已在正文最前面插入固定开头图");
                });
            });
        }).catch(function (e) { toast(e.message, true); });
    }

