(function () {
    "use strict";
    var seq = 0;
    var pending = {};

    function reply(id, ok, payload) {
        var message = { id: id, ok: ok };
        if (ok) { message.result = payload; } else { message.error = String(payload || "编辑区操作失败"); }
        try { parent.postMessage(message, "*"); } catch (e) { }
    }

    function notify(name) {
        try { parent.postMessage({ event: name }, "*"); } catch (e) { }
    }

    var IMG_HOST = "https://wbimg.local/";

    // 稿件里本机图记的是相对路径（图片/正文/<日期>/x.png），编辑区里换成虚拟主机地址才显示得出来；
    // 交回宿主时再换回相对路径，wbimg 的地址绝不写进稿件。原路径放在 data-wb-local 里带着。
    function displayHtml(html) {
        if (!html || String(html).indexOf("图片/") < 0) { return html; }
        return String(html).replace(/<img\b[^>]*>/gi, function (tag) {
            if (tag.indexOf("data-wb-local") >= 0) { return tag; }
            return tag.replace(/(\bsrc\s*=\s*")(图片\/[^"]*)"/i, function (all, pre, rel) {
                return pre + IMG_HOST + rel.slice(3) + '" data-wb-local="' + rel + '"';
            });
        });
    }

    function storeHtml(html) {
        if (!html || String(html).indexOf("data-wb-local") < 0) { return html; }
        return String(html).replace(/<img\b[^>]*>/gi, function (tag) {
            var found = /data-wb-local\s*=\s*"([^"]*)"/i.exec(tag);
            if (!found) { return tag; }
            var out = tag.replace(/\s+data-wb-local\s*=\s*"[^"]*"/i, "");
            return out.replace(/(\bsrc\s*=\s*")[^"]*"/i, "$1" + found[1] + '"');
        });
    }

    var api = {
        state: function () { return { html: storeHtml(window.editorHtml()), text: window.editorText() }; },
        html: function () { return storeHtml(window.editorHtml()); },
        text: function () { return window.editorText(); },
        setHtml: function (html) { window.editorSetHtml(displayHtml(html || "")); return true; },
        prepend: function (html) { window.editorPrepend(displayHtml(html || "")); return true; },
        insert: function (html) { window.editorInsert(displayHtml(html || "")); return true; },
        append: function (html) { window.editorAppend(displayHtml(html || "")); return true; },
        command: function (name) { window.editorCommand(name); return true; },
        format: function (color, size, lineHeight, tracking, align, before, after) {
            window.editorTextFormat(color, size, lineHeight, tracking, align || "", before, after);
            return true;
        },
        image: function (url) { window.editorImage(url); return true; },
        insertLocalImage: function (rel) { return window.editorInsertLocalImage(rel); },
        imageSrcs: function () {
            var out = [];
            var imgs = document.getElementById("editor").querySelectorAll("img");
            for (var i = 0; i < imgs.length; i++) { out.push(imgs[i].getAttribute("src") || ""); }
            return out;
        },
        formatState: function () { return window.editorFormatState(); },
        applyAsset: function (html, text) { window.editorApplyAsset(displayHtml(html), text || ""); return true; },
        selectedText: function () { return window.editorSelectedText(); },
        imageUrl: function () { return window.editorImageUrl(); },
        captionContext: function () { return window.editorCaptionContext(); },
        captionSet: function (text) { return window.editorCaptionSet(text || ""); },
        captionSweep: function () { return window.editorCaptionSweep(); },
        undo: function () { return window.editorUndo(); },
        canUndo: function () { return window.editorCanUndo(); },
        widgetDone: function (id, done) { return window.editorWidgetDone(id, done); },
        focus: function () { window.editorFocus(); return true; }
    };

    var mutating = { insert: 1, append: 1, command: 1, format: 1, image: 1, insertLocalImage: 1, applyAsset: 1, undo: 1, widgetDone: 1, captionSet: 1 };

    window.addEventListener("message", function (event) {
        var data = event.data;
        if (!data || !data.cmd) { return; }
        var id = data.id;
        var handler = api[data.cmd];
        if (!handler) { reply(id, false, "未知的编辑指令：" + data.cmd); return; }
        var result;
        try {
            result = handler.apply(null, data.args || []);
        } catch (error) {
            reply(id, false, error && error.message ? error.message : error);
            return;
        }
        reply(id, true, result);
        if (mutating[data.cmd]) { notify("dirty"); }
    });

    var editor = document.getElementById("editor");
    editor.addEventListener("input", function () { notify("dirty"); });
    editor.addEventListener("compositionend", function () { notify("dirty"); });
    document.addEventListener("keydown", function (event) {
        if (event.ctrlKey && event.key === "F5") { parent.postMessage({ event: "refresh" }, "*"); return; }
        if (event.ctrlKey && !event.altKey && !event.shiftKey && String(event.key).toLowerCase() === "s") {
            event.preventDefault();
            parent.postMessage({ event: "save" }, "*");
        }
    });

    window.addEventListener("load", function () { notify("ready"); });
}());
