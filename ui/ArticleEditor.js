(function () {
    "use strict";
    var editor = document.getElementById("editor");
    var profileTemplate = document.getElementById("profile-card-preview");
    var profileSelector = 'p[data-wechat-profile="workbench"]';

    function showProfileCards(container) {
        var cards = container.querySelectorAll(profileSelector);
        for (var i = 0; i < cards.length; i++) {
            var card = cards[i];
            if (card.shadowRoot) { continue; }
            card.contentEditable = "false";
            card.attachShadow({ mode: "open" }).appendChild(profileTemplate.content.cloneNode(true));
        }
    }

    showProfileCards(editor);
    var rememberedRange = null;
    var selectedImage = null;
    var history = [];
    var previous = editor.innerHTML;
    var composing = false;
    var refreshRequested = false;
    var DECO_ATTR = "data-wb-deco";

    // 非文本组件（发布时要在公众号后台插一次的、或只是排版块的）统一用 data-wb-widget 标记，
    // 编辑区里显示成还原样式，复制时由主程序翻译成微信认识的结构或直接剔除。
    var WIDGET_NAMES = {
        "mp-card": "小程序卡片",
        "mp-text": "小程序文字链接",
        "mp-image": "小程序图片跳转",
        "video-channel": "视频号占位",
        "audio": "音频占位",
        "location": "地理位置占位",
        "shop": "商品占位",
        "vote": "投票占位",
        "caption": "图注",
        "table": "表格"
    };

    function widgetNode(id) {
        return editor.querySelector('[data-wb-id="' + String(id).replace(/"/g, "") + '"]');
    }

    // 标题前的序号方块、短横线这类装饰不属于正文可输入范围：
    // 打上标记后它们变成不可编辑的原子元素，光标无法进入，加字只会落在标题文字前。
    function markDeco(node) {
        node.setAttribute(DECO_ATTR, "1");
        node.setAttribute("contenteditable", "false");
    }

    function plainText(node) {
        return (node && node.textContent ? node.textContent : "").replace(/[\s\u00a0]/g, "");
    }

    function markDecorations(container) {
        if (!container) { return; }
        var nodes = container.querySelectorAll("strong,span,em,b,i");
        for (var i = 0; i < nodes.length; i++) {
            var node = nodes[i];
            if (node.hasAttribute(DECO_ATTR)) { continue; }
            if (node.children && node.children.length) { continue; }
            if (node.closest && node.closest('p[data-wechat-profile="workbench"]')) { continue; }
            var text = plainText(node);
            var style = node.getAttribute("style") || "";
            if (/^\d{1,3}[、.．]?$/.test(text) && /background|border-radius|padding/.test(style)) {
                markDeco(node);
                continue;
            }
            if (text.length === 0 && /background/.test(style)) {
                var h = /height\s*:\s*([0-9.]+)px/i.exec(style);
                var w = /width\s*:\s*([0-9.]+)px/i.exec(style);
                if ((h && parseFloat(h[1]) <= 32) || (w && parseFloat(w[1]) <= 32) || /linear-gradient/.test(style)) {
                    markDeco(node);
                }
            }
        }
    }

    function cleanDecorations(container) {
        var clone = container.cloneNode(true);
        var marked = clone.querySelectorAll("[" + DECO_ATTR + "]");
        for (var i = 0; i < marked.length; i++) { marked[i].removeAttribute(DECO_ATTR); }
        var locked = clone.querySelectorAll("[contenteditable]");
        for (var j = 0; j < locked.length; j++) { locked[j].removeAttribute("contenteditable"); }
        return clone.innerHTML;
    }

    function firstEditableText(container) {
        var walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null, false);
        var node;
        while ((node = walker.nextNode())) {
            var holder = node.parentNode;
            if (holder && holder.closest && holder.closest("[" + DECO_ATTR + "]")) { continue; }
            if (plainText(node).length) { return node; }
        }
        return null;
    }

    function placeCaret(node, offset) {
        var range = document.createRange();
        range.setStart(node, offset);
        range.collapse(true);
        var selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        rememberedRange = range.cloneRange();
    }

    // 光标落在装饰前面（比如点标题行最左端、或按 Home）时，把它挪到标题文字的开头，而不是停进方块里。
    function fixCaret() {
        if (composing) { return; }
        var selection = window.getSelection();
        if (!selection || !selection.rangeCount || !selection.isCollapsed) { return; }
        var range = selection.getRangeAt(0);
        if (!inside(range.startContainer)) { return; }
        var anchor = range.startContainer;
        var anchorEl = anchor.nodeType === 3 ? anchor.parentNode : anchor;
        var deco = anchorEl && anchorEl.closest ? anchorEl.closest("[" + DECO_ATTR + "]") : null;
        if (deco) {
            var host = paragraphAt(deco);
            var hostText = host ? firstEditableText(host) : null;
            if (hostText) { placeCaret(hostText, 0); }
            return;
        }
        var paragraph = paragraphAt(anchor);
        if (!paragraph) { return; }
        var target = firstEditableText(paragraph);
        if (!target) { return; }
        var start = document.createRange();
        start.setStart(target, 0);
        start.collapse(true);
        if (range.compareBoundaryPoints(Range.START_TO_START, start) < 0) { placeCaret(target, 0); }
    }

    var fixingCaret = false;
    function runCaretFix() {
        if (fixingCaret || composing) { return; }
        fixingCaret = true;
        try { fixCaret(); } finally { fixingCaret = false; }
    }
    document.addEventListener("selectionchange", runCaretFix);
    editor.addEventListener("mouseup", runCaretFix);
    editor.addEventListener("keyup", runCaretFix);

    function adjacentDecoration(range, backward) {
        var node;
        if (backward) {
            if (range.startContainer.nodeType === 3 && range.startOffset > 0) { return null; }
            if (range.startContainer.nodeType === 1) {
                if (range.startOffset <= 0) { return null; }
                node = range.startContainer.childNodes[range.startOffset - 1];
            } else {
                node = range.startContainer;
            }
            while (node && node !== editor && !node.previousSibling) { node = node.parentNode; }
            if (!node || node === editor) { return null; }
            node = node.previousSibling;
            while (node && node.lastChild) { node = node.lastChild; }
            return node && node.nodeType === 1 && node.hasAttribute && node.hasAttribute(DECO_ATTR) ? node : null;
        }
        if (range.endContainer.nodeType === 3 && range.endOffset < range.endContainer.nodeValue.length) { return null; }
        if (range.endContainer.nodeType === 1 && range.endOffset < range.endContainer.childNodes.length) {
            node = range.endContainer.childNodes[range.endOffset];
        } else {
            node = range.endContainer;
        }
        while (node && node !== editor && !node.nextSibling) { node = node.parentNode; }
        if (!node || node === editor) { return null; }
        node = node.nextSibling;
        while (node && node.firstChild) { node = node.firstChild; }
        return node && node.nodeType === 1 && node.hasAttribute && node.hasAttribute(DECO_ATTR) ? node : null;
    }

    function guardDecorationDelete(range, backward) {
        return !!adjacentDecoration(range, backward);
    }

    markDecorations(editor);
    window.editorTakeRefresh = function () { var pending = refreshRequested; refreshRequested = false; return pending; };

    var componentOutline = document.getElementById("component-outline");
    var componentActions = document.getElementById("component-actions");
    var componentName = document.getElementById("component-name");
    var componentParent = document.getElementById("component-parent");
    var componentDelete = document.getElementById("component-delete");
    var selectedComponent = null;
    var componentSelector = "img,svg,hr,figure,table,td,th,li,blockquote,p,h1,h2,h3,h4,h5,h6,section,article,div";

    function parentComponent() {
        if (!selectedComponent || !selectedComponent.parentElement) { return null; }
        var parent = selectedComponent.parentElement.closest(componentSelector);
        return parent && parent !== editor && inside(parent) ? parent : null;
    }

    function updateComponentOutline() {
        if (!selectedComponent || selectedComponent === editor || !inside(selectedComponent)) {
            selectedComponent = null;
            componentOutline.hidden = componentActions.hidden = true;
            return;
        }
        var rect = selectedComponent.getBoundingClientRect();
        if (rect.bottom <= 0 || rect.top >= window.innerHeight) {
            componentOutline.hidden = componentActions.hidden = true;
            return;
        }
        componentOutline.hidden = componentActions.hidden = false;
        componentOutline.style.left = rect.left + "px";
        componentOutline.style.top = rect.top + "px";
        componentOutline.style.width = Math.max(3, rect.width) + "px";
        componentOutline.style.height = Math.max(3, rect.height) + "px";
        componentActions.style.left = Math.max(4, Math.min(rect.right, window.innerWidth - 6) - componentActions.offsetWidth) + "px";
        componentActions.style.top = (rect.top > 34 ? rect.top - 31 : Math.min(rect.bottom + 4, window.innerHeight - 34)) + "px";
        var widget = selectedComponent.getAttribute("data-wb-widget") || "";
        if (widget) {
            componentName.textContent = WIDGET_NAMES[widget] || "排版组件";
            componentParent.disabled = !parentComponent();
            return;
        }
        switch (selectedComponent.tagName.toLowerCase()) {
        case "img": componentName.textContent = "图片"; break;
        case "svg": componentName.textContent = "图形"; break;
        case "p": componentName.textContent = selectedComponent.matches(profileSelector) ? "公众号名片" : "段落"; break;
        case "hr": componentName.textContent = "分隔线"; break;
        default: componentName.textContent = "排版块";
        }
        componentParent.disabled = !parentComponent();
    }

    function clearComponentSelection() {
        selectedComponent = null;
        updateComponentOutline();
    }

    componentActions.addEventListener("mousedown", function (event) { event.preventDefault(); });
    componentParent.addEventListener("click", function () {
        var parent = parentComponent();
        if (!parent) { return; }
        selectedComponent = parent;
        selectedImage = null;
        updateComponentOutline();
    });
    componentDelete.addEventListener("click", function () {
        if (!selectedComponent || !inside(selectedComponent) || selectedComponent === editor) { return; }
        var target = selectedComponent;
        var range = document.createRange();
        range.setStartBefore(target);
        range.collapse(true);
        target.parentNode.removeChild(target);
        clearComponentSelection();
        selectedImage = null;
        rememberedRange = range;
        restoreSelection();
        record();
    });
    window.addEventListener("scroll", updateComponentOutline);
    window.addEventListener("resize", updateComponentOutline);


    function inside(node) {
        return !!node && (node === editor || editor.contains(node.nodeType === 3 ? node.parentNode : node));
    }

    function rememberSelection() {
        var selection = window.getSelection();
        if (selection.rangeCount && inside(selection.getRangeAt(0).commonAncestorContainer)) {
            rememberedRange = selection.getRangeAt(0).cloneRange();
        }
    }

    function placeAtEnd() {
        var range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        return range;
    }

    function restoreSelection() {
        editor.focus();
        var selection = window.getSelection();
        if (!rememberedRange || !inside(rememberedRange.commonAncestorContainer)) {
            rememberedRange = placeAtEnd();
        }
        selection.removeAllRanges();
        selection.addRange(rememberedRange);
        return rememberedRange;
    }

    function record() {
        var current = editor.innerHTML;
        if (current === previous) { return; }
        history.push(previous);
        if (history.length > 50) { history.shift(); }
        previous = current;
    }

    function paragraphAt(node) {
        if (node.nodeType === 3) { node = node.parentNode; }
        while (node && node !== editor) {
            if (/^(P|H[1-6]|DIV|BLOCKQUOTE|LI)$/.test(node.tagName)) { return node; }
            node = node.parentNode;
        }
        return null;
    }

    function insertHtml(html, block) {
        var range = restoreSelection();
        var temp = document.createElement("div");
        var fragment = document.createDocumentFragment();
        temp.innerHTML = html;
        showProfileCards(temp);
        if (block) {
            var container = paragraphAt(range.startContainer);
            if (container && range.collapsed) {
                range.setStartAfter(container);
                range.collapse(true);
            }
        }
        while (temp.firstChild) { fragment.appendChild(temp.firstChild); }
        var tail = fragment.lastChild;
        if (!tail) { return; }
        range.deleteContents();
        range.insertNode(fragment);
        range.setStartAfter(tail);
        range.collapse(true);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        rememberSelection();
        clearComponentSelection();
        selectedImage = null;
        markDecorations(editor);
        record();
    }

    function escapeText(value) {
        var div = document.createElement("div");
        div.textContent = value;
        return div.innerHTML;
    }

    window.editorSession = function () { return editor.getAttribute("data-session"); };
    window.editorHtml = function () { return cleanDecorations(editor); };
    window.editorText = function () { return editor.innerText || ""; };
    window.editorClipboardSnapshot = function () { return { html: cleanDecorations(editor), text: editor.innerText || "" }; };
    window.editorSelectedText = function () { return rememberedRange ? rememberedRange.toString().trim() : ""; };
    window.editorCanUndo = function () { return history.length > 0; };
    window.editorImageUrl = function () { return inside(selectedImage) ? selectedImage.getAttribute("src") : ""; };

    // ---------- 图注 ----------
    // 公众号正文里没有「图注」这个字段：它就是图片下面紧挨着的一段灰色小字。
    // 所以这里也不另造结构，图注 = 紧跟图后的一段 p[data-wb-widget="caption"]，
    // 加/改/删都按「这张图的附属段落」处理，粘贴到公众号原样保留。
    var OPENER_IMAGE = "18b9836f43dfbad6e4a7a3579311bf7d";
    var CAPTION_STYLE = "margin:6px 0 18px;font-size:12px;line-height:1.7;color:#8A8F99;text-align:center;";

    function isCaption(node) {
        return !!(node && node.getAttribute && node.getAttribute("data-wb-widget") === "caption");
    }

    function isOpenerImage(img) {
        return String(img.getAttribute("src") || "").indexOf(OPENER_IMAGE) >= 0;
    }

    function blockOf(node) {
        var walk = node;
        while (walk && walk !== editor) {
            if (/^(P|DIV|SECTION|FIGURE|BLOCKQUOTE|LI|H[1-6])$/i.test(walk.tagName)) { return walk; }
            walk = walk.parentNode;
        }
        return null;
    }

    function contentImages() {
        var all = Array.prototype.slice.call(editor.querySelectorAll("img"));
        return all.filter(function (img) { return !isOpenerImage(img); });
    }

    function imageOfBlock(block) {
        if (!block) { return null; }
        if (block.tagName === "IMG") { return block; }
        return block.querySelector ? block.querySelector("img") : null;
    }

    function captionAfter(img) {
        var block = blockOf(img) || img;
        var next = block.nextElementSibling;
        return isCaption(next) ? next : null;
    }

    function captionAtCaret() {
        var range = rememberedRange;
        if (!range || !inside(range.startContainer)) { return null; }
        var node = range.startContainer;
        if (node.nodeType === 3) { node = node.parentNode; }
        while (node && node !== editor) {
            if (isCaption(node)) { return node; }
            node = node.parentNode;
        }
        return null;
    }

    function nearestImageBefore(container) {
        var list = contentImages();
        var best = null;
        for (var i = 0; i < list.length; i++) {
            var pos = container.compareDocumentPosition(list[i]);
            // 图在光标前面（PRECEDING），或者光标落在包着这张图的空块里（CONTAINED_BY）
            if ((pos & Node.DOCUMENT_POSITION_PRECEDING) || (pos & Node.DOCUMENT_POSITION_CONTAINED_BY)) { best = list[i]; }
        }
        return best;
    }

    // 当前要配图注的那张图：先看选中的图，再看光标是不是在图注里，最后看光标前最近的一张图。
    function resolveCaptionImage() {
        if (inside(selectedImage)) { return selectedImage; }
        var cap = captionAtCaret();
        if (cap) { return imageOfBlock(cap.previousElementSibling); }
        var range = rememberedRange;
        if (!range || !inside(range.startContainer)) { return null; }
        var block = blockOf(range.startContainer);
        if (block && imageOfBlock(block)) { return imageOfBlock(block); }
        return nearestImageBefore(range.startContainer);
    }

    window.editorCaptionContext = function () {
        var img = resolveCaptionImage();
        var list = contentImages();
        if (!img) { return { has: false, total: list.length }; }
        var cap = captionAfter(img);
        return {
            has: true,
            total: list.length,
            index: list.indexOf(img) + 1,
            src: String(img.getAttribute("src") || ""),
            text: cap ? String(cap.textContent || "").trim() : "",
            bound: !!(cap && cap.getAttribute("data-wb-bound") === "1")
        };
    };

    // 有就改、没有就贴着这张图插一段；text 为空视为删掉这条图注。
    window.editorCaptionSet = function (text) {
        var img = resolveCaptionImage();
        if (!img) { return { ok: false, reason: "先点一下要配图注的那张图" }; }
        var list = contentImages();
        var block = blockOf(img) || img;
        var host = block.parentNode;
        if (!host) { return { ok: false, reason: "这张图还不在正文里" }; }
        var cap = captionAfter(img);
        var had = !!cap;
        var value = String(text || "").replace(/\s+/g, " ").trim();
        var index = list.indexOf(img) + 1;
        if (!value) {
            if (cap) { host.removeChild(cap); record(); markDecorations(editor); }
            return { ok: true, removed: had, updated: false, index: index, total: list.length };
        }
        if (cap) {
            if (String(cap.textContent || "").trim() !== value) { cap.textContent = value; }
            cap.setAttribute("data-wb-bound", "1");
        } else {
            cap = document.createElement("p");
            cap.setAttribute("data-wb-widget", "caption");
            cap.setAttribute("data-wb-bound", "1");
            cap.setAttribute("data-wb-id", "c" + new Date().getTime().toString(36));
            cap.setAttribute("style", CAPTION_STYLE);
            cap.textContent = value;
            host.insertBefore(cap, block.nextSibling);
        }
        record();
        markDecorations(editor);
        selectedImage = null;
        return { ok: true, updated: had, index: index, total: list.length };
    };

    // 图被删掉后，绑定过的图注不该留在原地变成孤字；手写的普通段落不动。
    function sweepLooseCaptions() {
        var caps = editor.querySelectorAll('[data-wb-widget="caption"][data-wb-bound="1"]');
        var removed = 0;
        var selection = window.getSelection();
        var anchor = selection && selection.anchorNode ? selection.anchorNode : null;
        for (var i = 0; i < caps.length; i++) {
            var cap = caps[i];
            if (anchor && (cap === anchor || cap.contains(anchor))) { continue; }
            if (imageOfBlock(cap.previousElementSibling)) { continue; }
            cap.parentNode.removeChild(cap);
            removed += 1;
        }
        if (removed) {
            record();
            markDecorations(editor);
            try { parent.postMessage({ event: "captionSwept", count: removed }, "*"); } catch (e) { }
        }
        return removed;
    }

    window.editorCaptionSweep = function () { return sweepLooseCaptions(); };

    window.editorUndo = function () {
        if (!history.length) { return false; }
        editor.innerHTML = history.pop();
        showProfileCards(editor);
        markDecorations(editor);
        previous = editor.innerHTML;
        clearComponentSelection();
        selectedImage = null;
        rememberedRange = placeAtEnd();
        restoreSelection();
        return true;
    };

    window.editorFormatState = function () {
        var selection = window.getSelection();
        var live = selection && selection.rangeCount ? selection.getRangeAt(0) : null;
        var range = (live && inside(live.commonAncestorContainer)) ? live : rememberedRange;
        if (!range || !inside(range.commonAncestorContainer)) { return null; }
        var start = paragraphAt(range.startContainer);
        var end = paragraphAt(range.endContainer);
        var blocks = [];
        var all = Array.prototype.slice.call(editor.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,blockquote"));
        all.forEach(function (el) {
            if (el === start || el === end) { blocks.push(el); return; }
            var box = document.createRange();
            box.selectNode(el);
            if (!range.collapsed && range.compareBoundaryPoints(Range.END_TO_START, box) < 0 &&
                    range.compareBoundaryPoints(Range.START_TO_END, box) > 0) { blocks.push(el); }
        });
        if (start && blocks.indexOf(start) < 0) { blocks.push(start); }
        if (!blocks.length) { blocks.push(editor); }

        function rgbToHex(value) {
            var m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i.exec(value || "");
            if (!m) { return value === "transparent" ? "" : (value || ""); }
            if (m[4] !== undefined && Number(m[4]) < 0.9) { return ""; }
            function hex(n) { var s = Number(n).toString(16); return s.length < 2 ? "0" + s : s; }
            return "#" + hex(m[1]) + hex(m[2]) + hex(m[3]);
        }

        function textTarget(el) {
            if (!el.querySelectorAll) { return el; }
            var walker = document.createTreeWalker(el, 4, null, false);
            var node;
            while ((node = walker.nextNode())) {
                if (node.nodeValue && node.nodeValue.trim()) { return node.parentNode; }
            }
            return el;
        }

        function pick(fn) {
            var vals = [];
            blocks.forEach(function (el) {
                var v = fn(el);
                if (v !== null && v !== undefined && v !== "" && vals.indexOf(v) < 0) { vals.push(v); }
            });
            if (!vals.length) { return ""; }
            return vals.length > 1 ? "-" : vals[0];
        }

        return {
            color: pick(function (el) { return rgbToHex(getComputedStyle(textTarget(el)).color); }),
            size: pick(function (el) { return String(Math.round(parseFloat(getComputedStyle(textTarget(el)).fontSize) || 0)); }),
            track: pick(function (el) {
                var v = getComputedStyle(textTarget(el)).letterSpacing;
                return v === "normal" ? "0" : String(Math.round((parseFloat(v) || 0) * 10) / 10);
            }),
            line: pick(function (el) {
                var v = getComputedStyle(el).lineHeight;
                if (!v || v === "normal") { return ""; }
                var fs = parseFloat(getComputedStyle(el).fontSize) || 16;
                return String(Math.round((parseFloat(v) || 0) / fs * 100) / 100);
            }),
            align: pick(function (el) {
                var v = getComputedStyle(el).textAlign || "start";
                return v === "start" ? "left" : (v === "end" ? "right" : v);
            }),
            before: pick(function (el) { return String(Math.round(parseFloat(getComputedStyle(el).marginTop) || 0)); }),
            after: pick(function (el) { return String(Math.round(parseFloat(getComputedStyle(el).marginBottom) || 0)); })
        };
    };

    window.editorCommand = function (command) {
        restoreSelection();
        if (command === "heading") {
            document.execCommand("formatBlock", false, "<h3>");
        } else {
            document.execCommand(command, false, null);
        }
        rememberSelection();
        record();
    };


    window.editorTextFormat = function (color, fontSize, lineHeight, letterSpacing, alignment, before, after) {
        var range = restoreSelection();
        var paragraph = paragraphAt(range.startContainer);
        if (!paragraph && range.collapsed) {
            var block = document.createElement("p");
            block.innerHTML = "<br>";
            range.insertNode(block);
            range.selectNodeContents(block);
            range.collapse(true);
            rememberedRange = range;
            paragraph = block;
        }
        var paragraphs = Array.from(editor.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,blockquote,:scope > div:not(:has(p,h1,h2,h3,h4,h5,h6,li,blockquote))"));
        if (paragraph && paragraphs.indexOf(paragraph) < 0) { paragraphs.push(paragraph); }
        var endParagraph = paragraphAt(range.endContainer);
        if (endParagraph && paragraphs.indexOf(endParagraph) < 0) { paragraphs.push(endParagraph); }
        for (var i = 0; i < paragraphs.length; i++) {
            var candidate = paragraphs[i];
            var box = document.createRange();
            box.selectNode(candidate);
            if (candidate === paragraph ||
                (!range.collapsed && range.compareBoundaryPoints(Range.END_TO_START, box) < 0 &&
                    range.compareBoundaryPoints(Range.START_TO_END, box) > 0)) {
                if (lineHeight) { candidate.style.lineHeight = lineHeight; }
                if (alignment) { candidate.style.textAlign = alignment; }
                if (before) { candidate.style.marginTop = before; }
                if (after) { candidate.style.marginBottom = after; }
            }
        }
        if (range.collapsed && paragraph) {
            if (color) { paragraph.style.color = color; }
            if (fontSize) { paragraph.style.fontSize = fontSize; }
            if (letterSpacing) { paragraph.style.letterSpacing = letterSpacing; }
        } else if (!range.collapsed && (color || fontSize || letterSpacing)) {
            var fragment = range.extractContents();
            var walker = document.createTreeWalker(fragment, 4, null, false);
            var texts = [];
            var node;
            while ((node = walker.nextNode())) {
                if (node.nodeValue.trim()) { texts.push(node); }
            }
            for (var j = 0; j < texts.length; j++) {
                var span = document.createElement("span");
                if (color) { span.style.color = color; }
                if (fontSize) { span.style.fontSize = fontSize; }
                if (letterSpacing) { span.style.letterSpacing = letterSpacing; }
                texts[j].parentNode.replaceChild(span, texts[j]);
                span.appendChild(texts[j]);
            }
            var tail = fragment.lastChild;
            range.insertNode(fragment);
            if (tail) {
                range.setStartAfter(tail);
                range.collapse(true);
                rememberedRange = range;
                restoreSelection();
            }
        }
        record();
    };


    window.editorInsert = function (html) { insertHtml(html, true); };
    window.editorAppend = function (html) { rememberedRange = placeAtEnd(); insertHtml(html, true); };
    window.editorPrepend = function (html) {
        var temp = document.createElement("div");
        temp.innerHTML = html || "";
        showProfileCards(temp);
        var anchor = editor.firstChild;
        while (temp.lastChild) { editor.insertBefore(temp.lastChild, anchor); }
        markDecorations(editor);
        record();
        clearComponentSelection();
        selectedImage = null;
    };
    window.editorImage = function (url) {
        insertImageBlock(url);
    };

    window.editorApplyAsset = function (html, replacement) {
        if (!replacement) {
            insertHtml(html, true);
            return;
        }
        var temp = document.createElement("div");
        temp.innerHTML = html;
        var walker = document.createTreeWalker(temp, 4, null, false);
        var target = null;
        var node;
        while ((node = walker.nextNode())) {
            if (!node.nodeValue.trim() || /^[\s0-9０-９QqAa]+$/.test(node.nodeValue)) { continue; }
            if (!target || node.nodeValue.trim().length > target.nodeValue.trim().length) { target = node; }
        }
        if (!target) {
            insertHtml(html, true);
            return;
        }
        target.nodeValue = replacement;
        var range = restoreSelection();
        var paragraph = paragraphAt(range.startContainer);
        if (paragraph && paragraph === paragraphAt(range.endContainer) &&
                paragraph.innerText.trim() === replacement) {
            range.selectNode(paragraph);
            rememberedRange = range;
            insertHtml(temp.innerHTML, false);
        } else {
            var span = document.createElement("span");
            var source = target.parentNode;
            var styles = [];
            while (source && source !== temp) {
                if (source.style && source.style.cssText) { styles.unshift(source.style.cssText); }
                source = source.parentNode;
            }
            span.style.cssText = styles.join(";");
            span.style.display = "inline";
            span.textContent = replacement;
            insertHtml(span.outerHTML, false);
        }
    };

    document.addEventListener("selectionchange", rememberSelection);
    editor.addEventListener("compositionstart", function () { composing = true; });
    editor.addEventListener("compositionend", function () {
        composing = false;
        record();
    });
    editor.addEventListener("input", function (event) {
        if (!composing && !event.isComposing) {
            sweepLooseCaptions();
            record();
        }
        updateComponentOutline();
    });
    editor.addEventListener("click", function (event) {
        var target = event.target;
        selectedImage = target && target.tagName === "IMG" ? target : null;
        selectedComponent = target && target.closest(componentSelector);
        updateComponentOutline();
        while (target && target !== editor) {
            if (target.tagName === "A") { event.preventDefault(); break; }
            target = target.parentNode;
        }
    });
    document.addEventListener("keydown", function (event) {
        if (event.ctrlKey && event.key === "F5") { event.preventDefault(); refreshRequested = true; }
    });
    editor.addEventListener("keydown", function (event) {
        if (event.keyCode === 27) { clearComponentSelection(); selectedImage = null; }
        if (!composing && (event.keyCode === 8 || event.keyCode === 46)) {
            var selection = window.getSelection();
            if (selection && selection.rangeCount && selection.isCollapsed &&
                    guardDecorationDelete(selection.getRangeAt(0), event.keyCode === 8)) {
                event.preventDefault();
                fixCaret();
                return;
            }
        }
        if (!composing && event.ctrlKey && !event.altKey && !event.shiftKey) {
            var key = String(event.key || "").toLowerCase();
            if (key === "b" || event.keyCode === 66) {
                event.preventDefault();
                window.editorCommand("bold");
                return;
            }
            if (key === "u" || event.keyCode === 85) {
                event.preventDefault();
                window.editorCommand("underline");
                return;
            }
        }
        if (!composing && event.ctrlKey && !event.shiftKey && event.keyCode === 90) {
            event.preventDefault();
            window.editorUndo();
        }
    });
    function insertImageBlock(url, rel) {
        if (inside(selectedImage)) {
            selectedImage.setAttribute("src", url);
            if (rel) { selectedImage.setAttribute("data-wb-local", rel); }
            else { selectedImage.removeAttribute("data-wb-local"); }
            selectedImage = null;
            record();
            return;
        }
        var image = document.createElement("img");
        image.setAttribute("src", url);
        if (rel) { image.setAttribute("data-wb-local", rel); }
        image.style.cssText = "max-width:100%;height:auto;";
        var wrapper = document.createElement("p");
        wrapper.style.cssText = "text-align:center;margin:16px 0;";
        wrapper.appendChild(image);
        insertHtml(wrapper.outerHTML, true);
    }

    editor.addEventListener("paste", function (event) {
        event.preventDefault();
        var data = event.clipboardData || window.clipboardData;
        if (!data) { return; }
        var text = data.getData("Text") || "";
        var html = data.getData("text/html") || "";
        var urls = [];
        if (html) {
            var temp = document.createElement("div");
            temp.innerHTML = html;
            Array.prototype.forEach.call(temp.querySelectorAll("img"), function (img) {
                var src = img.getAttribute("src") || "";
                if (/^https?:\/\/[^\s]+/i.test(src) && urls.indexOf(src) < 0) { urls.push(src); }
            });
        }
        if (urls.length) {
            for (var i = 0; i < urls.length; i++) { insertImageBlock(urls[i]); }
            var rest = text.trim();
            if (rest && !/^https?:\/\/\S+$/.test(rest)) {
                insertHtml(escapeText(text).replace(/\r\n?|\n/g, "<br>"), false);
            }
            return;
        }
        var file = null;
        if (data.files && data.files.length) {
            for (var k = 0; k < data.files.length; k++) {
                if (/^image\//.test(data.files[k].type)) { file = data.files[k]; break; }
            }
        }
        if (file) {
            var reader = new FileReader();
            reader.onload = function () {
                var dataUrl = String(reader.result || "");
                // 图交给宿主落到 图片\正文\<日期>\，正文里只记相对路径（传不上去的图，发布时才是真麻烦）
                try { parent.postMessage({ event: "pastedImage", dataUrl: dataUrl, name: file.name || "" }, "*"); }
                catch (e) {
                    insertImageBlock(dataUrl);
                    record();
                    try { parent.postMessage({ event: "localImage" }, "*"); } catch (e2) { }
                }
            };
            reader.readAsDataURL(file);
            return;
        }
        if (text) { insertHtml(escapeText(text).replace(/\r\n?|\n/g, "<br>"), false); }
    });
    editor.addEventListener("drop", function (event) { event.preventDefault(); });
    window.editorSetHtml = function (html) {
        editor.innerHTML = html;
        showProfileCards(editor);
        markDecorations(editor);
        previous = editor.innerHTML;
        history.length = 0;
        selectedImage = null;
        clearComponentSelection();
        rememberedRange = placeAtEnd();
        editor.scrollTop = 0;
    };
    window.editorFocus = function () { editor.focus(); };
    // 宿主把图存成文件后，用相对路径回插：界面显示走虚拟主机，正文里留 data-wb-local 记原路径
    window.editorInsertLocalImage = function (rel) {
        var path = String(rel || "").replace(/^图片\//, "");
        if (!path) { return false; }
        insertImageBlock("https://wbimg.local/" + path, String(rel));
        record();
        return true;
    };
    // 发布清单里勾「已在后台插好」，状态直接写回正文的 data-wb-done，随稿件一起保存，不用另存字段。
    window.editorWidgetDone = function (id, done) {
        var node = widgetNode(id);
        if (!node) { return false; }
        if (done) { node.setAttribute("data-wb-done", "1"); }
        else { node.removeAttribute("data-wb-done"); }
        record();
        return true;
    };
    window.editorScrollTop = function () { return editor.scrollTop; };
}());