(function () {
    "use strict";

    var perf = window.__perf = { script: Math.round(performance.now()) };

    var $ = function (id) { return document.getElementById(id); };

    // 今天的日期键，汇总页按它判断「今天」与跨年显示；boot 时重新取一次
    var todayKey = today();

    var S = {
        dates: [],
        dayIndex: 0,
        draftIndex: 0,
        day: null,
        stash: null,
        stashMode: false,
        draft: null,
        library: [],
        libraryCount: 0,
        dirty: false,
        ready: false,
        loadedKey: "",
        cardPage: 0,
        seq: 0
    };

    var els = {
        boot: $("boot"),
        bootTip: $("bootTip"),
        app: $("app"),
        crumb: $("crumb"),
        saveState: $("saveState"),
        statusText: $("statusText"),
        dateList: $("dateList"),
        dateCount: $("dateCount"),
        stashEntry: $("stashEntry"),
        stashCount: $("stashCount"),
        draftList: $("draftList"),
        draftDate: $("draftDate"),
        draftCount: $("draftCount"),
        newDate: $("newDate"),
        title: $("titleInput"),
        summary: $("summaryInput"),
        summaryRow: $("summaryRow"),
        audience: $("audienceInput"),
        audienceRow: $("audienceRow"),
        gradeRow: $("gradeRow"),
        gradeHint: $("gradeHint"),
        tools: $("tools"),
        editorFrame: $("editorFrame"),
        cardText: $("cardText"),
        cardTextCol: $("cardTextCol"),
        cardLinkInput: $("cardLinkInput"),
        cardLinkTitle: $("cardLinkTitle"),
        cardSourceBar: $("cardSourceBar"),
        cardSourceTitle: $("cardSourceTitle"),
        btnCardLink: $("btnCardLink"),
        btnCardLinkClear: $("btnCardLinkClear"),
        canvas: $("canvas"),
        coverRow: $("coverRow"),
        coverSlot: $("coverSlot"),
        coverHint: $("coverHint"),
        btnCoverPick: $("btnCoverPick"),
        btnCoverClear: $("btnCoverClear"),
        cardImages: $("cardImages"),
        pagerFrame: $("pagerFrame"),
        pagerPrev: $("pagerPrev"),
        pagerNext: $("pagerNext"),
        pagerCount: $("pagerCount"),
        pagerDots: $("pagerDots"),
        cardImagesTip: $("cardImagesTip"),
        btnCardImageAdd: $("btnCardImageAdd"),
        btnCardImageDel: $("btnCardImageDel"),
        emptyState: $("emptyState"),
        originBar: $("originBar"),
        library: $("library"),
        libList: $("libList"),
        libName: $("libName"),
        libCount: $("libCount"),
        btnSave: $("btnSave"),
        btnCopyText: $("btnCopyText"),
        btnCopyRich: $("btnCopyRich"),
        btnPreview: $("btnPreview"),
        btnLibrary: $("btnLibrary"),
        btnAddArticle: $("btnAddArticle"),
        btnAddCard: $("btnAddCard"),
        btnLibMerge: $("btnLibMerge"),
        modalLayer: $("modalLayer"),
        toast: $("toast"),
        menu: $("menu")
    };

    function esc(value) {
        return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
            return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
        });
    }

    function pad(n) { return (n < 10 ? "0" : "") + n; }

    // ---------- 主程序通道 ----------
    var hostSeq = 0;
    var hostPending = {};

    function hostCall(cmd, params, timeoutMs) {
        return new Promise(function (resolve, reject) {
            var id = "h" + (++hostSeq);
            var wait = timeoutMs || 12000;
            var timer = setTimeout(function () {
                if (hostPending[id]) { delete hostPending[id]; reject(new Error("主程序没有响应，请稍后再试。")); }
            }, wait);
            hostPending[id] = {
                resolve: function (v) { clearTimeout(timer); resolve(v); },
                reject: function (e) { clearTimeout(timer); reject(e); }
            };
            chrome.webview.postMessage({ id: id, cmd: cmd, params: params || {} });
        });
    }

    chrome.webview.addEventListener("message", function (event) {
        var m = event.data;
        if (!m) { return; }
        if (m.event) { handleEvent(m.event, m.data); return; }
        var waiter = hostPending[m.id];
        if (!waiter) { return; }
        delete hostPending[m.id];
        if (m.ok) { waiter.resolve(m.result); } else {
            var err = new Error(m.error || "操作失败");
            err.code = m.code || "unknown";
            waiter.reject(err);
        }
    });

    function handleEvent(name, data) {
        if (name === "toast") { toast(data && data.text || "", !!(data && data.error)); return; }
        if (name === "wxProgress") {
            var live = document.querySelector("#modalLayer [data-role=result]");
            if (live) { live.textContent = (data && data.text) || ""; }
            return;
        }
        if (name === "beforeClose") { beforeClose(data && data.request); return; }
        if (name === "diskChanged") { onDiskChanged(data); return; }
        if (name === "newTab") {
            var url = data && data.url ? String(data.url) : "";
            if (!url) { return; }
            addWxTab(url);
        }
        if (name === "wxPopupTab") { adoptWxPopupTab(data && data.id); return; }
    }

    // ---------- 编辑区通道 ----------
    var frameReady = false;
    var frameWaiters = [];
    var frameSeq = 0;
    var framePending = {};

    function ensureFrame() {
        if (frameReady) { return Promise.resolve(); }
        return new Promise(function (resolve, reject) {
            frameWaiters.push(resolve);
            setTimeout(function () { reject(new Error("正文编辑区加载超时，请重新打开工作台。")); }, 10000);
        });
    }

    function frameCall(cmd, args) {
        return ensureFrame().then(function () {
            return new Promise(function (resolve, reject) {
                var id = "f" + (++frameSeq);
                var timer = setTimeout(function () {
                    if (framePending[id]) { delete framePending[id]; reject(new Error("正文编辑区没有响应，请稍后再试。")); }
                }, 10000);
                framePending[id] = {
                    resolve: function (v) { clearTimeout(timer); resolve(v); },
                    reject: function (e) { clearTimeout(timer); reject(e); }
                };
                els.editorFrame.contentWindow.postMessage({ id: id, cmd: cmd, args: args || [] }, "*");
            });
        });
    }

    window.addEventListener("message", function (event) {
        if (!els.editorFrame.contentWindow || event.source !== els.editorFrame.contentWindow) { return; }
        var m = event.data;
        if (!m) { return; }
        if (m.event) {
            if (m.event === "ready") {
                frameReady = true;
                perf.frame = Math.round(performance.now());
                var waiters = frameWaiters; frameWaiters = [];
                waiters.forEach(function (fn) { fn(); });
            } else if (m.event === "dirty") {
                markDirty();
            } else if (m.event === "refresh") {
                refreshWorkbench();
            } else if (m.event === "save") {
                saveDraft();
            } else if (m.event === "localImage") {
                toast("粘贴的是本地截图，能显示，但发布前要换成图片链接。", true);
            } else if (m.event === "pastedImage") {
                savePastedImage(m);
            } else if (m.event === "captionSwept") {
                markDirty();
                toast("图片删掉了，" + (m.count > 1 ? m.count + " 条图注" : "图注") + "也一起删了。");
            }
            return;
        }
        var waiter = framePending[m.id];
        if (!waiter) { return; }
        delete framePending[m.id];
        if (m.ok) { waiter.resolve(m.result); } else { waiter.reject(new Error(m.error || "编辑区操作失败")); }
    });

    // 编辑区粘进来的图：先落盘到 图片\正文\<日期>\，再用相对路径插回正文。
    // 存不下就退回内嵌，至少图不丢，同时明确告诉用户这张图发布时会被拦。
    function savePastedImage(m) {
        hostCall("saveBodyImage", { data: m.dataUrl, name: m.name || "" }).then(function (res) {
            return frameCall("insertLocalImage", [res.path]).then(function () {
                markDirty();
                toast("图已存到 图片\\正文\\" + (res.day || "") + "\\");
            });
        }).catch(function (e) {
            frameCall("image", [m.dataUrl]).then(function () {
                markDirty();
                toast("图没存进图片文件夹（" + e.message + "），先内嵌在正文里了", true);
            }).catch(function (e2) { toast(e2.message, true); });
        });
    }

    // ---------- 状态 ----------
    function applyState(res) {
        if (!res) { return; }
        // 宿主每次快照都带递增序号：比手上旧的直接丢，避免晚到的回包把界面拽回上一版
        if (res.seq && S.seq && res.seq < S.seq) { return; }
        if (res.seq) { S.seq = res.seq; }
        closeNotesPane();
        S.dates = res.dates || [];
        S.dayIndex = res.dayIndex || 0;
        S.draftIndex = res.draftIndex || 0;
        S.day = res.day || null;
        S.stash = res.stash || null;
        S.stashMode = !!res.stashMode;
        S.draft = res.draft || null;
        setLibrary(null, res.libraryCount);   // 条目不在主快照里，这里只跟条数（见 04-wx.js setLibrary）
        S.dirty = false;
        S.loadedKey = "";
        S.ready = true;
        updateSaveState();
        renderAll();
    }

    function renderAll() {
        renderDates();
        renderDrafts();
        renderDoc();
        updateCrumb();
    }

    function updateCrumb() {
        var d = new Date();
        var date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
        els.crumb.textContent = date + " · " + weekdayOf(date) + " · " + pad(d.getHours()) + ":" + pad(d.getMinutes());
        var stashCount = S.stash ? S.stash.count : 0;
        els.stashCount.textContent = stashCount;
        els.stashEntry.classList.toggle("active", S.stashMode);
        els.stashEntry.title = stashCount
            ? "存稿箱有 " + stashCount + " 篇没定日期的稿件"
            : "没定发布日期的稿件放这里，不占日历上的任何一天";
        if (S.stashMode) {
            els.draftDate.textContent = "存稿箱";
            els.draftCount.textContent = stashCount ? "共 " + stashCount + " 篇 · 未定日期" : "";
        } else {
            els.draftDate.textContent = S.day ? S.day.date : "选一个日期";
            els.draftCount.textContent = S.day ? "共 " + S.day.count + " 篇" : "";
        }
        els.dateCount.textContent = "共 " + S.dates.length + " 天";
    }

    function weekdayOf(date) {
        var hit = null;
        S.dates.forEach(function (d) { if (d.date === date) { hit = d.weekday; } });
        return hit || "";
    }

    function renderDates() {
        els.dateList.innerHTML = "";
        if (!S.dates.length) {
            els.dateList.innerHTML = '<p class="rail-empty">还没有任何日期，先新建一个日期开始写稿。</p>';
            return;
        }
        S.dates.forEach(function (d, i) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "date-item" + (!S.stashMode && i === S.dayIndex ? " active" : "");
            b.innerHTML = '<span class="d-date">' + esc(d.date.slice(5)) + '</span><span class="d-week">' + esc(d.weekday) +
                '</span><span class="d-count">' + d.count + '</span>';
            b.title = d.date + " · " + d.weekday + " · " + d.count + " 篇稿件";
            b.dataset.index = i;
            b.addEventListener("click", function () { selectDate(i); });
            b.addEventListener("contextmenu", function (event) {
                event.preventDefault();
                showMenu(event, [{
                    label: "删除 " + d.date + "（" + d.count + " 篇）",
                    danger: true,
                    action: function () { removeDate(); }
                }]);
            });
            els.dateList.appendChild(b);
        });
    }

    // ---------- 转化分级 ----------
    // 按「能不能引来付费用户」分三档，只给自己排期和判优先级用，不进正文。
    var GRADE_NAME = { red: "红", yellow: "黄", blue: "蓝" };
    var GRADE_TEXT = {
        red: "垂直到一个具体人群，有明确购买场景",
        yellow: "方向泛一些，可能吸引部分付费用户",
        blue: "办事指南、便民服务，基本不涉及转化"
    };

    function gradeLabel(grade) {
        if (!grade) { return "未定级"; }
        if (!GRADE_NAME[grade]) { return "未定级"; }
        return GRADE_NAME[grade] + "：" + GRADE_TEXT[grade];
    }

    function gradeButtons() {
        return Array.prototype.slice.call(document.querySelectorAll(".grade-btn"));
    }

    function currentGrade() {
        var on = document.querySelector(".grade-btn.is-on");
        return on ? String(on.getAttribute("data-grade") || "") : "";
    }

    function paintGrade(grade) {
        var g = GRADE_NAME[grade] ? grade : "";
        gradeButtons().forEach(function (b) {
            var on = String(b.getAttribute("data-grade") || "") === g;
            b.classList.toggle("is-on", on);
            b.setAttribute("aria-pressed", on ? "true" : "false");
            b.disabled = !S.draft;
        });
        if (els.gradeHint) { els.gradeHint.textContent = gradeLabel(g) + (S.draft ? "" : "（先选一篇稿件）"); }
    }

    // ---------- 配图 ----------
    // 图片存在 数据\图片\<稿件id>\，稿件里记相对路径。界面可能是 file:// 起，也可能是
    // https://workbench.local 起，所以先走虚拟主机 wbimg.local，失败再退回 file://。
    var IMG_HOST = "https://wbimg.local/";

    function fileSrc(abs) {
        if (!abs) { return ""; }
        var parts = String(abs).replace(/\\/g, "/").split("/");
        var out = [];
        for (var i = 0; i < parts.length; i++) { out.push(i === 0 ? parts[i] : encodeURIComponent(parts[i])); }
        return "file:///" + out.join("/");
    }

    function imgSrc(rel) {
        var path = String(rel || "").replace(/^图片\//, "");
        if (/^https?:\/\//i.test(rel)) { return rel; }
        return IMG_HOST + path.split("/").map(encodeURIComponent).join("/");
    }

    function imageEl(rel, abs, alt) {
        var img = document.createElement("img");
        img.alt = alt || "";
        img.decoding = "async";
        var fellBack = false;
        img.addEventListener("error", function () {
            if (fellBack) { return; }
            fellBack = true;
            var fb = fileSrc(abs);
            if (fb) { img.src = fb; }
        });
        img.src = imgSrc(rel);
        return img;
    }

    function zoomImage(rel, abs) {
        var box = document.createElement("div");
        box.className = "img-zoom";
        box.appendChild(imageEl(rel, abs, "大图"));
        openModal({ title: "看大图", className: "img-modal", body: box, buttons: [] });
    }

    function renderCover() {
        var d = S.draft;
        var isArticle = !!d && d.kind !== "card";
        els.coverRow.hidden = !isArticle;
        if (!isArticle) { return; }
        els.coverSlot.innerHTML = "";
        els.coverSlot.classList.toggle("has-img", !!d.cover);
        if (d.cover) {
            els.coverSlot.appendChild(imageEl(d.cover, d.coverAbs, "封面"));
        } else {
            var span = document.createElement("span");
            span.className = "cover-empty";
            span.textContent = "封面";
            els.coverSlot.appendChild(span);
        }
        els.btnCoverPick.textContent = d.cover ? "换图" : "选图";
        els.btnCoverPick.disabled = false;
        els.btnCoverClear.hidden = !d.cover;
        els.coverHint.textContent = d.cover ? "存草稿时自动上传这张" : "公众号草稿必须有封面";
        if (els.coverSlot) { els.coverSlot.title = els.coverHint.textContent + "，点一下选图"; }
    }

    // 贴图稿左侧的图片预览：一次只显示一张，左右翻页，跟公众号图片消息在手机上翻图的手感一致
    function clampCardPage(total) {
        if (!total) { S.cardPage = 0; return; }
        if (typeof S.cardPage !== "number" || isNaN(S.cardPage) || S.cardPage < 0) { S.cardPage = 0; }
        if (S.cardPage > total - 1) { S.cardPage = total - 1; }
    }

    function pageCardImages(delta) {
        var list = (S.draft && S.draft.images) || [];
        if (list.length < 2) { return; }
        // 到头就停住，不绕回第一张：读者一眼能看出「后面没有图了」
        var next = S.cardPage + delta;
        if (next < 0 || next > list.length - 1) { return; }
        S.cardPage = next;
        renderCardImages();
    }

    function renderCardImages() {
        var d = S.draft;
        var isCard = !!d && d.kind === "card";
        els.cardImages.hidden = !isCard;
        els.canvas.classList.toggle("is-card", isCard);
        if (!isCard) { els.pagerFrame.innerHTML = ""; els.pagerDots.innerHTML = ""; return; }
        var list = d.images || [];
        var abs = d.imagesAbs || [];
        clampCardPage(list.length);
        els.pagerFrame.innerHTML = "";
        els.pagerFrame.classList.toggle("is-empty", !list.length);
        if (list.length) {
            var big = imageEl(list[S.cardPage], abs[S.cardPage], "第 " + (S.cardPage + 1) + " 张配图");
            big.title = "点开看大图";
            big.addEventListener("click", function () { zoomImage(list[S.cardPage], abs[S.cardPage]); });
            els.pagerFrame.appendChild(big);
        } else {
            var hint = document.createElement("span");
            hint.className = "pager-empty";
            hint.textContent = "还没有配图";
            els.pagerFrame.appendChild(hint);
        }
        els.pagerCount.textContent = (list.length ? S.cardPage + 1 : 0) + " / " + list.length;
        els.pagerPrev.disabled = S.cardPage <= 0;
        els.pagerNext.disabled = S.cardPage >= list.length - 1;
        if (!list.length) { els.pagerPrev.disabled = true; els.pagerNext.disabled = true; }
        els.pagerPrev.title = els.pagerPrev.disabled ? "已经是第一张" : "上一张";
        els.pagerNext.title = els.pagerNext.disabled ? "已经是最后一张" : "下一张";
        els.pagerDots.hidden = list.length < 2;
        els.pagerDots.innerHTML = "";
        list.forEach(function (_, i) {
            var dot = document.createElement("button");
            dot.type = "button";
            dot.className = "pager-dot" + (i === S.cardPage ? " is-on" : "");
            dot.title = "第 " + (i + 1) + " 张";
            dot.addEventListener("click", function () { S.cardPage = i; renderCardImages(); });
            els.pagerDots.appendChild(dot);
        });
        els.btnCardImageDel.disabled = !list.length;
        // 图片消息里第一张就是封面，翻到第一页时挂个角标，别让人以为还要另设封面
        if (list.length && S.cardPage === 0) {
            var badge = document.createElement("span");
            badge.className = "pager-badge";
            badge.textContent = "封面";
            els.pagerFrame.appendChild(badge);
        }
        els.cardImagesTip.textContent = list.length
            ? "共 " + list.length + "/20 张，第 1 张就是封面，顺序即发布顺序"
            : "图片消息最多 20 张，第 1 张就是封面";
    }

    // 贴图文末的「原文」：图片消息没有阅读原文，但发表时能关联一篇原文，文末就是可点的原文条
    function cardSource() {
        return {
            url: (S.draft && S.draft.sourceUrl) || "",
            title: (S.draft && S.draft.sourceTitle) || ""
        };
    }

    function renderCardSource() {
        var src = cardSource();
        els.btnCardLinkClear.hidden = !src.url;
        // 没关联原文时不留白，直接说明这一步得等长文发出去：图和文案可以先做好，只有链接要后补
        els.cardSourceBar.hidden = false;
        if (!src.url) {
            els.cardSourceBar.classList.add("is-empty");
            els.cardSourceTitle.textContent = "还没关联原文：图和文案可以先做完，等长文发出去把链接填上来";
            els.cardSourceTitle.title = "";
            return;
        }
        els.cardSourceBar.classList.remove("is-empty");
        els.cardSourceTitle.textContent = src.title || src.url;
        els.cardSourceTitle.title = src.url;
    }

    function applyCardSource() {
        if (!S.draft || S.draft.kind !== "card") { return; }
        var url = (els.cardLinkInput.value || "").trim();
        if (!url) { toast("先填原文链接", true); return; }
        if (!/^https?:\/\//i.test(url)) { toast("链接要以 http:// 或 https:// 开头", true); return; }
        var title = (els.cardLinkTitle.value || "").trim();
        S.draft.sourceUrl = url;
        S.draft.sourceTitle = title;
        markDirty();
        renderCardSource();
        if (title) { toast("原文记下了，发表贴图时在后台关联这一条"); return; }
        // 标题空着就去原文页面读一次，填成后台将来会显示的那一条
        hostCall("linkTitle", { url: url }).then(function (res) {
            var got = (res && res.title) || "";
            if (!got || !S.draft || S.draft.sourceUrl !== url) { return; }
            S.draft.sourceTitle = got;
            els.cardLinkTitle.value = got;
            markDirty();
            renderCardSource();
            toast("标题已从原文页面读出来");
        }).catch(function (e) {
            toast((e && e.message) || "没读到标题，手动填一下", true);
        });
    }

    function clearCardSource() {
        if (!S.draft || S.draft.kind !== "card" || !S.draft.sourceUrl) { return; }
        S.draft.sourceUrl = "";
        S.draft.sourceTitle = "";
        els.cardLinkInput.value = "";
        els.cardLinkTitle.value = "";
        markDirty();
        renderCardSource();
        toast("原文已清掉");
    }


    function pickImage(role) {        if (!S.draft) { return; }
        hostCall("imagePick", { role: role }).then(function (res) {
            if (!res || res.cancel) { return; }
            var paths = res.paths || [];
            var abs = res.abs || [];
            if (!paths.length) { return; }
            if (role === "cover") {
                S.draft.cover = paths[0];
                S.draft.coverAbs = abs[0] || "";
            } else {
                // 官方接口：图片消息最多 20 张，首张即封面，超出的直接不收
                var room = 20 - (S.draft.images || []).length;
                var take = paths.slice(0, Math.max(0, room));
                if (take.length < paths.length) { toast("图片消息最多 20 张，多出的 " + (paths.length - take.length) + " 张没加进来", true); }
                S.draft.images = (S.draft.images || []).concat(take);
                S.draft.imagesAbs = (S.draft.imagesAbs || []).concat(abs.slice(0, take.length));
                S.cardPage = S.draft.images.length - 1;   // 翻到刚加的那张
            }
            S.dirty = true;
            updateSaveState();
            renderCover();
            renderCardImages();
            toast(role === "cover" ? "封面换成这张了，保存后生效" : "加了 " + paths.length + " 张图，保存后生效");
        }).catch(function (e) { toast(e.message, true); });
    }

    function clearCover() {
        if (!S.draft || !S.draft.cover) { return; }
        S.draft.cover = "";
        S.draft.coverAbs = "";
        S.dirty = true;
        updateSaveState();
        renderCover();
        toast("封面已移除，保存后归档未再使用的旧图");
    }

    function removeCardImage(index) {
        if (!S.draft) { return; }
        var list = S.draft.images || [];
        var abs = S.draft.imagesAbs || [];
        if (index < 0 || index >= list.length) { return; }
        list.splice(index, 1);
        abs.splice(index, 1);
        S.draft.images = list;
        S.draft.imagesAbs = abs;
        S.dirty = true;
        updateSaveState();
        renderCardImages();
        toast("移除了第 " + (index + 1) + " 张，保存后生效");
    }

    function renderDrafts() {        els.draftList.innerHTML = "";
        var inStash = !!S.stashMode;
        var list = inStash ? (S.stash && S.stash.drafts) : (S.day && S.day.drafts);
        if (!list) { return; }
        if (!list.length) {
            els.draftList.innerHTML = inStash
                ? '<p class="rail-empty">存稿箱是空的。点下面「＋ 文章」先起一篇，定好日期再移出去。</p>'
                : '<p class="rail-empty">这一天还没有稿件，用下面的「＋ 文章」开始。</p>';
            return;
        }
        list.forEach(function (d) {
            var row = document.createElement("div");
            var active = inStash ? (!!S.stash && d.index === S.stash.index) : (d.index === S.draftIndex);
            row.className = "draft-item" + (active ? " active" : "");
            row.dataset.index = d.index;
            var label = (d.kind === "card" ? "贴图 " : "文章 ") + pad(d.number);
            var dot = GRADE_NAME[d.grade]
                ? '<span class="grade-dot ' + d.grade + '" title="转化分级 ' + gradeLabel(d.grade) + '"></span>'
                : '';
            row.innerHTML = '<span class="badge ' + (d.kind === "card" ? "card" : "article") + '">' + label + '</span>' +
                dot + '<span class="draft-title">' + esc(d.title) + '</span>';
            row.title = d.title + (inStash ? "（存稿，未定发布日期）" : "");
            bindDraftDrag(row, d, inStash);
            row.addEventListener("contextmenu", function (event) {
                event.preventDefault();
                if (inStash) {
                    showMenu(event, [{
                        label: "指定发布日期…",
                        action: function () { askStashDate(); }
                    }, {
                        label: "收藏本篇",
                        action: function () { favoriteDraft(d.index); }
                    }, {
                        label: "删除《" + d.title + "》",
                        danger: true,
                        action: function () { removeDraft(); }
                    }]);
                } else {
                    var menu = [];
                    if (d.kind !== "card") {
                        menu.push({ label: "转成贴图", action: function () { convertToCard(); } });
                    }
                    menu.push({ label: "收藏本篇", action: function () { favoriteDraft(d.index); } });
                    menu.push({ label: "移入存稿箱", action: function () { draftToStash(d.index); } });
                    menu.push({ label: "删除《" + d.title + "》", danger: true, action: function () { removeDraft(); } });
                    showMenu(event, menu);
                }
            });
            els.draftList.appendChild(row);
        });
    }

    // 摘要和目标受众都是「一进稿子就整段看得见」的字段：高度跟着内容长，超过上限再滚动
    function fitField(el, maxHeight) {
        if (!el) { return; }
        el.style.height = "auto";
        var h = el.scrollHeight;
        if (h > 0) { el.style.height = (h > maxHeight ? maxHeight : h) + "px"; }
        el.style.overflowY = (h > maxHeight) ? "auto" : "hidden";
    }
    function fitSummary() { fitField(els.summary, 104); }
    function fitAudience() { fitField(els.audience, 190); }
    window.addEventListener("resize", function () { fitSummary(); fitAudience(); });

    // 宽屏时把封面和转化分级挪到正文左边的空白处，窄屏再收回顶部，避免把正文挤没了
    function placeMetaRail() {
        var rail = $("penRail");
        var canvas = $("canvas");
        if (!rail || !canvas || !els.coverRow || !els.gradeRow) { return; }
        var isArticle = !!S.draft && S.draft.kind !== "card";
        // 竖栏只能待在纸张左边的空白里，宽度按实际留白算，最多 240，太窄就收回顶部
        var paperW = (els.editorFrame && !els.editorFrame.hidden) ? els.editorFrame.offsetWidth : 0;
        var gutter = paperW ? (canvas.clientWidth - paperW) / 2 : 0;
        var railW = Math.min(240, Math.floor(gutter - 24));
        var toRail = isArticle && railW >= 150;
        if (toRail) { canvas.style.setProperty("--rail-w", railW + "px"); }
        else { canvas.style.removeProperty("--rail-w"); }
        if (toRail) {
            $("penCoverHost").appendChild(els.coverRow);
            $("penGradeHost").appendChild(els.gradeRow);
        } else {
            $("titleRow").appendChild(els.coverRow);
            $("summaryRow").appendChild(els.gradeRow);
        }
        rail.hidden = !toRail;
        canvas.classList.toggle("has-rail", toRail);
    }
    window.addEventListener("resize", placeMetaRail);

    function renderDoc() {
        var draft = S.draft;
        var isArticle = !!draft && draft.kind !== "card";
        els.title.disabled = !draft;
        els.title.value = draft ? draft.title : "";
        els.summary.value = draft ? (draft.summary || "") : "";
        els.summaryRow.hidden = !isArticle;
        fitSummary();
        els.audience.value = draft ? (draft.audience || "") : "";
        els.audience.disabled = !draft;
        fitAudience();
        paintGrade(draft ? (draft.grade || "") : "");
        els.tools.hidden = !isArticle;
        els.editorFrame.hidden = !isArticle;
        els.cardText.hidden = !(draft && draft.kind === "card");
        els.cardTextCol.hidden = !(draft && draft.kind === "card");
        els.emptyState.hidden = !!draft;
        renderCover();
        renderCardImages();
        renderOriginBar();
        placeMetaRail();

        if (isArticle) {
            var where = S.stashMode ? "stash:" + (S.stash ? S.stash.index : 0) : S.dayIndex + ":" + S.draftIndex;
            var key = where + ":" + draft.title + ":" + (draft.fragment || "").length;
            if (S.loadedKey !== key) {
                S.loadedKey = key;
                frameCall("setHtml", [draft.fragment || ""]).catch(function (e) { toast(e.message, true); });
            }
        }
        if (draft && draft.kind === "card") {
            els.cardText.value = draft.text || "";
            els.cardLinkInput.value = draft.sourceUrl || "";
            els.cardLinkTitle.value = draft.sourceTitle || "";
            renderCardSource();
        }
        updateButtons();
        els.btnCopyText.textContent = draft && draft.kind === "card" ? "复制文案" : "复制正文";
    }

    function updateButtons() {
        var draft = S.draft;
        var isArticle = !!draft && draft.kind !== "card";
        $("deviceSwitch").hidden = false;
        els.btnSave.disabled = !draft;
        els.btnCopyText.disabled = !draft;
        els.btnCopyRich.disabled = !isArticle;
        els.btnPreview.disabled = !isArticle;
        els.btnAddArticle.disabled = !(S.day || S.stashMode);
        els.btnAddCard.disabled = !(S.day || S.stashMode);
        Array.prototype.forEach.call(els.tools.querySelectorAll(".tool"), function (btn) {
            btn.disabled = !isArticle;
        });
    }

    function markDirty() {
        if (!S.draft) { return; }
        if (!S.dirty) {
            S.dirty = true;
            updateSaveState();
            setStatus("有未保存的改动");
        }
    }

    function updateSaveState() {
        if (S.dirty) {
            els.saveState.className = "save-state dirty";
            els.saveState.lastElementChild.textContent = "未保存";
        } else {
            els.saveState.className = "save-state";
            els.saveState.lastElementChild.textContent = "已保存";
        }
    }

    function setStatus(text) { els.statusText.textContent = text; }

    // ---------- 编辑区主干：视口、取字段、保存、复盘增删 ----------
    // 这一段是"一篇稿子从界面到宿主"的主路：设备视口与 toast、collectEditor 取字段、
    // saveDraft 落库、刷新与增删日期/稿件。
    // 换位置（选稿、定日期、长按拖拽）在 02-editor-move.js；固定文末在 02-editor-footer.js；
    // 笔记与追溯浏览器在 02-editor-notes.js；粘贴与选图在 02-editor-input.js。

    // ---------- 手机端 / 电脑端 读者视口 ----------
    var deviceMode = "phone";
    function setDevice(mode) {
        deviceMode = mode === "pc" ? "pc" : "phone";
        var canvas = $("canvas");
        canvas.classList.toggle("is-pc", deviceMode === "pc");
        canvas.classList.toggle("is-phone", deviceMode === "phone");
        Array.prototype.forEach.call($("deviceSwitch").querySelectorAll("button"), function (btn) {
            btn.classList.toggle("is-on", btn.dataset.device === deviceMode);
        });
        try { localStorage.setItem("wb.device", deviceMode); } catch (e) { }
    }

    var toastTimer = 0;
    function toast(text, isError) {
        if (!text) { return; }
        clearTimeout(toastTimer);
        els.toast.textContent = text;
        els.toast.className = "toast" + (isError ? " error" : "");
        els.toast.hidden = false;
        toastTimer = setTimeout(function () { els.toast.hidden = true; }, isError ? 4200 : 2400);
    }

    // ---------- 编辑数据 ----------
    function collectEditor() {
        if (hasUnappliedNotes()) { return Promise.reject(new Error("请先应用或取消内部追溯的改动。")); }
        if (!S.draft) { return Promise.resolve(null); }
        var title = els.title.value;
        var summary = els.summary.value;
        var audience = els.audience.value;
        var grade = currentGrade();
        if (S.draft.kind === "card") {
            return Promise.resolve({ title: title, summary: "", audience: audience, grade: grade, text: els.cardText.value, html: null, images: (S.draft.images || []).slice(), sourceUrl: S.draft.sourceUrl || "", sourceTitle: S.draft.sourceTitle || "" });
        }
        return frameCall("state").then(function (state) {
            return { title: title, summary: summary, audience: audience, grade: grade, text: state.text, html: state.html, cover: S.draft.cover || "" };
        });
    }

    function collectSafely() {
        if (hasUnappliedNotes()) { return collectEditor(); }
        return collectEditor().catch(function () { return null; });
    }


    // ---------- 保存 / 复制 / 预览 ----------
    // 宿主在回包里捎带的合并/补丁记录，翻成一句人话
    function hostNotesText(res) {
        if (!res) { return ""; }
        var parts = [];
        var merged = res.merged || [];
        if (merged.length) {
            var clash = 0;
            merged.forEach(function (s) { if (String(s).indexOf("两边都改过") >= 0) { clash++; } });
            if (clash) { parts.push(clash + " 个字段两边都改过，留了磁盘那一版，本地那版已存进 数据\\冲突"); }
            if (merged.length - clash > 0) { parts.push("磁盘上的 " + (merged.length - clash) + " 处改动已合进来"); }
        }
        if (res.patch) {
            var ap = (res.patch.applied || []).length;
            var rj = (res.patch.rejected || []).length;
            if (ap) { parts.push("应用了 " + ap + " 条补丁"); }
            if (rj) { parts.push(rj + " 条补丁因稿件已被改过而没应用"); }
        }
        return parts.join("；");
    }

    var lastDiskSync = 0;
    function onDiskChanged(data) {
        if (!S.ready || S.dirty) { return; }
        var now = Date.now();
        if (now - lastDiskSync < 1500) { return; }
        lastDiskSync = now;
        hostCall("reload").then(function (res) {
            if (S.dirty) { return; }
            applyState(res);
            var f = data && data.file;
            var file = f === "存稿.json" ? "存稿箱" : (f === "待应用补丁.json" ? "补丁" : "稿件");
            var extra = hostNotesText(res);
            setStatus(file + "在磁盘上被改过，已重新读入");
            toast(file + "在磁盘上被改过，已重新读入" + (extra ? "；" + extra : ""));
        }).catch(function () { });
    }

    function saveDraft() {
        if (!S.draft) { return Promise.resolve(false); }
        var editorPayload = null;
        return collectEditor().then(function (payload) {
            editorPayload = payload;
            return hostCall("save", { payload: payload });
        }).then(function (res) {
            hostCall("mirrorClear").catch(function () { });
            S.dirty = false;
            updateSaveState();
            // 左侧列表上的分级圆点要跟着改：save 回话里只有合并结果、没有整天列表，就地改这一行再重画
            var rail = S.stashMode ? (S.stash && S.stash.drafts) : (S.day && S.day.drafts);
            var at = S.stashMode ? (S.stash ? S.stash.index : -1) : S.draftIndex;
            if (rail && at >= 0 && rail[at]) { rail[at].grade = (editorPayload && editorPayload.grade) || ""; renderDrafts(); }
            var extra = hostNotesText(res);
            setStatus(extra ? "已保存到本地 · " + extra : "已保存到本地");
            if (extra) {
                toast(extra);
                // 合并过（尤其有冲突）之后，编辑区显示的已经不是磁盘上的那一版了，重读一次对齐
                hostCall("reload").then(function (state) {
                    if (!S.dirty) { applyState(state); }
                }).catch(function () { });
            }
            return true;
        }).catch(function (e) {
            toast(e.message, true);
            setStatus("保存失败");
            return false;
        });
    }

    function copyText() {
        collectEditor().then(function (payload) {
            return hostCall("copyText", { payload: payload });
        }).then(function (res) {
            setStatus(res.message);
            toast(res.message);
        }).catch(function (e) { toast(e.message, true); });
    }

    function copyRich() {
        frameCall("state").then(function (state) {
            return hostCall("copyRich", { payload: { html: state.html, text: state.text } });
        }).then(function (res) {
            setStatus(res.message);
            toast(res.message);
        }).catch(function (e) { toast(e.message, true); });
    }

    function previewArticle() {
        var title = els.title.value || "未命名文章";
        frameCall("state").then(function (state) {
            return hostCall("preview", { payload: { html: state.html } });
        }).then(function (res) {
            // The WeChat editor adds an article icon to internal links after pasting.
            var articleLink = 'a[href^="https://mp.weixin.qq.com/s/"],a[href^="https://mp.weixin.qq.com/s?"]';
            var articleLinkIcons = 'a[href^="https://mp.weixin.qq.com/s/"]::before,a[href^="https://mp.weixin.qq.com/s?"]::before';
            var previewStyle = '<style>' +
                articleLink + '{color:#576b95!important;text-decoration:underline!important;text-underline-offset:3px}' +
                articleLinkIcons + '{content:"";display:inline-block;box-sizing:border-box;width:11px;height:14px;' +
                'margin:0 4px 0 1px;vertical-align:-2px;border:1px solid currentColor;border-radius:1px;' +
                'background:linear-gradient(currentColor,currentColor) 2px 3px/5px 1px no-repeat,' +
                'linear-gradient(currentColor,currentColor) 2px 6px/5px 1px no-repeat,' +
                'linear-gradient(currentColor,currentColor) 2px 9px/3px 1px no-repeat}' +
                '</style>';
            openPreview("公众号预览 · " + title, res.html.replace("</head>", previewStyle + "</head>"), true);
        }).catch(function (e) { toast(e.message, true); });
    }

    // ---------- 复盘 / 新增 / 删除 ----------
    function refreshWorkbench() {
        collectSafely().then(function (payload) {
            return hostCall("refresh", { payload: payload });
        }).then(function (res) {
            var extra = hostNotesText(res);
            applyState(res);
            toast(res.message || "内容已刷新");
            if (extra) { toast(extra); }
            if (res.warning) { toast(res.warning, true); }
        }).catch(function (e) { toast(e.message, true); });
    }

    function addDate() {
        var date = els.newDate.value;
        if (!date) { toast("先选一个日期。", true); return; }
        collectSafely().then(function (payload) {
            return hostCall("addDate", { date: date, payload: payload });
        }).then(function (res) {
            applyState(res);
            setStatus("已切换到 " + date);
        }).catch(function (e) { toast(e.message, true); });
    }

    function addDraft(kind) {
        var inStash = !!S.stashMode;
        collectSafely().then(function (payload) {
            return hostCall(inStash ? "addStashDraft" : "addDraft", { kind: kind, payload: payload });
        }).then(function (res) {
            applyState(res);
            els.title.focus();
            els.title.select();
        }).catch(function (e) { toast(e.message, true); });
    }

    function removeDraft() {
        var title = S.draft ? S.draft.title : "";
        confirmDialog("删除稿件", "确定删除《" + title + "》？删除后无法从界面上恢复。", "删除").then(function (ok) {
            if (!ok) { return; }
            hostCall("deleteDraft", {}).then(function (res) {
                applyState(res);
                toast(res.message || "已删除稿件");
            }).catch(function (e) { toast(e.message, true); });
        });
    }

    function removeDate() {
        if (!S.day) { return; }
        confirmDialog("删除日期", "确定删除 " + S.day.date + " 及该日期下的 " + S.day.count + " 篇稿件？", "删除").then(function (ok) {
            if (!ok) { return; }
            hostCall("deleteDate", {}).then(function (res) {
                applyState(res);
                toast(res.message || "已删除日期");
            }).catch(function (e) { toast(e.message, true); });
        });
    }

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

    // ---------- 粘贴、文本格式、选图 ----------
    // 从剪贴板与素材目录往正文里送内容的入口：富文本粘贴、格式设置、封面与配图挑选。
    // 落盘的图走宿主 saveBodyImage，界面只负责把返回的相对路径插回正文。

    function pasteRichText() {
        hostCall("pasteRich").then(function (res) {
            return frameCall("insert", [res.html]);
        }).then(function () {
            markDirty();
            toast("已粘贴富文本");
        }).catch(function (e) { toast(e.message, true); });
    }

    function showTextFormat() {
        frameCall("formatState").then(function (snap) {
            snap = snap || {};
            function val(key) { return snap[key] && snap[key] !== "-" ? snap[key] : ""; }
            function ph(key, fallback) { return snap[key] === "-" ? "未统一" : (snap[key] ? "原 " + snap[key] : fallback); }
            var m = openModal({
                title: "文字格式",
                html:
                    '<p class="hint">下面填的是选中文字当前的格式；选中的几段各不相同的地方显示「未统一」。改哪一项就动哪一项，没改的保持原样。</p>' +
                    '<div class="field-row">' +
                    '<div class="field"><label>文字色号</label><input id="tfColor" type="text" value="' + esc(val("color")) + '" placeholder="' + esc(ph("color", "#333333")) + '" spellcheck="false"></div>' +
                    '<div class="field"><label>字号（px）</label><input id="tfSize" type="number" min="8" max="72" value="' + esc(val("size")) + '" placeholder="' + esc(ph("size", "15")) + '"></div>' +
                    '</div>' +
                    '<div class="field-row">' +
                    '<div class="field"><label>行距倍数</label><input id="tfLine" type="number" min="1" max="5" step="0.01" value="' + esc(val("line")) + '" placeholder="' + esc(ph("line", "2")) + '"></div>' +
                    '<div class="field"><label>字距（px）</label><input id="tfTrack" type="number" min="0" max="10" step="0.1" value="' + esc(val("track")) + '" placeholder="' + esc(ph("track", "1")) + '"></div>' +
                    '</div>' +
                    '<div class="field-row">' +
                    '<div class="field"><label for="tfBefore">段前距（px）</label><input id="tfBefore" type="number" min="0" step="any" value="' + esc(val("before")) + '" placeholder="' + esc(ph("before", "沿用原值")) + '"></div>' +
                    '<div class="field"><label for="tfAfter">段后距（px）</label><input id="tfAfter" type="number" min="0" step="any" value="' + esc(val("after")) + '" placeholder="' + esc(ph("after", "沿用原值")) + '"></div>' +
                    '</div>' +
                    '<div class="field"><label>段落对齐</label><select id="tfAlign">' +
                    '<option value="">' + (snap.align === "-" ? "未统一" : (snap.align ? "原 " + snap.align : "沿用段落")) + '</option>' +
                    '<option value="left">左对齐</option><option value="center">居中</option><option value="justify">两端对齐</option></select></div>',
                buttons: [
                    { label: "取消", action: function (close) { close(); } },
                    {
                        label: "应用", kind: "primary", action: function (close) {
                            var before = m.root.querySelector("#tfBefore");
                            var after = m.root.querySelector("#tfAfter");
                            if (!before.validity.valid || !after.validity.valid) {
                                toast("段前距和段后距请输入大于或等于 0 的数字。", true);
                                return;
                            }
                            var applied = false;
                            function field(id) { return m.root.querySelector(id); }
                            function diff(id, key) {
                                var raw = field(id).value.trim();
                                if (raw === "") { return ""; }
                                if (snap[key] && raw === String(snap[key])) { return ""; }
                                applied = true;
                                return raw;
                            }
                            var color = diff("#tfColor", "color");
                            if (color && !/^#?[0-9a-fA-F]{6}$/.test(color)) { toast("请输入 6 位色号，例如 #333333。", true); return; }
                            var size = diff("#tfSize", "size");
                            var line = diff("#tfLine", "line");
                            var track = diff("#tfTrack", "track");
                            var beforeValue = diff("#tfBefore", "before");
                            var afterValue = diff("#tfAfter", "after");
                            var align = field("#tfAlign").value;
                            if (align) { applied = true; }
                            if (!applied) {
                                toast("没有改动，格式保持原样。");
                                close();
                                return;
                            }
                            frameCall("format", [
                                color ? "#" + color.replace(/^#/, "") : "",
                                size ? size + "px" : "",
                                line,
                                track ? track + "px" : "",
                                align,
                                beforeValue === "" ? "" : beforeValue + "px",
                                afterValue === "" ? "" : afterValue + "px"
                            ]).then(function () {
                                markDirty();
                                close();
                            }).catch(function (e) { toast(e.message, true); });
                        }
                    }
                ]
            });
        }).catch(function (e) { toast(e.message, true); });
    }

    function showImagePicker() {
        var selected = "";
        frameCall("imageUrl").then(function (url) {
            selected = url || "";
            return hostCall("imageUrls", { payload: { selected: selected } });
        }).then(function (res) {
            var list = (res.urls || []).map(function (u) { return '<option value="' + esc(u) + '"></option>'; }).join("");
            var m = openModal({
                title: "插图或换图",
                html: '<p class="hint">从稿件「配图链接」里选一个地址，或粘贴新的图片链接。</p>' +
                    '<div class="field"><label>图片地址</label><input id="imageUrl" type="text" list="imageUrlList" value="' + esc(selected) + '" spellcheck="false"><datalist id="imageUrlList">' + list + '</datalist></div>',
                buttons: [
                    { label: "取消", action: function (close) { close(); } },
                    {
                        label: "插入", kind: "primary", action: function (close) {
                            var url = m.root.querySelector("#imageUrl").value.trim();
                            if (!/^https?:\/\/[^\s<>"()]+$/i.test(url)) { toast("请输入有效的 HTTP 或 HTTPS 图片地址。", true); return; }
                            frameCall("image", [url]).then(function () {
                                markDirty();
                                toast("已插入图片");
                                close();
                            }).catch(function (e) { toast(e.message, true); });
                        }
                    }
                ]
            });
        }).catch(function (e) { toast(e.message, true); });
    }
    // ---------- 选择与换位置 ----------
    // 选日期、选稿件、存稿箱、把存稿定到某天、以及长按抓起改顺序。
    // 这里的每个动作都只发一条命令，下标算术与事务顺序在宿主 DraftMoves 里，界面不重算。

    // ---------- 选择 ----------
    function selectDate(index) {
        if (!S.ready) { return; }
        if (!S.stashMode && index === S.dayIndex) { return; }
        collectSafely().then(function (payload) {
            return hostCall("selectDate", { index: index, payload: payload });
        }).then(function (res) {
            applyState(res);
        }).catch(function (e) { toast(e.message, true); });
    }

    function selectDraft(index) {
        if (!S.ready) { return; }
        if (!S.stashMode && index === S.draftIndex) { return; }
        collectSafely().then(function (payload) {
            return hostCall("selectDraft", { index: index, payload: payload });
        }).then(function (res) {
            applyState(res);
        }).catch(function (e) { toast(e.message, true); });
    }

    function openStash() {
        if (!S.ready) { return; }
        if (S.stashMode) { return; }
        collectSafely().then(function (payload) {
            return hostCall("selectStash", { index: S.stash && S.stash.count ? S.stash.index : 0, payload: payload });
        }).then(function (res) {
            applyState(res);
        }).catch(function (e) { toast(e.message, true); });
    }

    function selectStashDraft(index) {
        if (!S.ready) { return; }
        if (S.stashMode && S.stash && index === S.stash.index) { return; }
        collectSafely().then(function (payload) {
            return hostCall("selectStash", { index: index, payload: payload });
        }).then(function (res) {
            applyState(res);
        }).catch(function (e) { toast(e.message, true); });
    }

    /// 存稿指定发布日期：问一个日期，移过去并打开那一篇。
    function askStashDate(index) {
        var target = typeof index === "number" ? index : null;
        showFieldForm({
            title: "指定发布日期",
            tip: "这篇会从存稿箱移到那一天，排在当天最后。日期没有对应的一天时会自动建出来。",
            okLabel: "移到这天",
            fields: [{ key: "date", label: "发布日期", type: "date", value: defaultPublishDate() }],
            onSubmit: function (values, close) {
                var date = values.date;
                if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast("请选择日期", true); return false; }
                close();
                stashToDate(date, target);
            }
        });
    }

    function defaultPublishDate() {
        var d = new Date();
        d.setDate(d.getDate() + 1);
        return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    }

    function stashToDate(date, index) {
        return stashToDateAt(date, -1, index);
    }

    function stashToDateAt(date, toIndex, index) {
        collectSafely().then(function (payload) {
            return hostCall("stashToDate", { date: date, toIndex: toIndex, index: index, payload: payload });
        }).then(function (res) {
            applyState(res);
            toast(res.message || ("已排到 " + date));
        }).catch(function (e) { toast(e.message, true); });
    }

    function draftToStash(index) {
        collectSafely().then(function (payload) {
            return hostCall("draftToStash", { dayIndex: S.dayIndex, index: index, payload: payload });
        }).then(function (res) {
            applyState(res);
            toast(res.message || "已退回存稿箱");
        }).catch(function (e) { toast(e.message, true); });
    }

    // ---------- 长按抓起：换日期 / 调顺序 ----------
    var press = null;
    var LONG_PRESS_MS = 330;
    var dragSuppressUntil = 0;

    function bindDraftDrag(row, d, inStash) {
        row.addEventListener("pointerdown", function (event) {
            if (event.button !== 0 || event.isPrimary === false) { return; }
            startPress(row, d, event, !!inStash);
        });
        row.addEventListener("click", function (event) {
            if (Date.now() < dragSuppressUntil) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (inStash) { selectStashDraft(d.index); }
            else { selectDraft(d.index); }
        });
    }

    function startPress(row, d, event, inStash) {
        cancelPress();
        press = {
            row: row, d: d, fromStash: !!inStash, pointerId: event.pointerId,
            x: event.clientX, y: event.clientY,
            dragging: false, target: null, ghost: null, timer: 0
        };
        var p = press;
        p.timer = setTimeout(function () { activateDrag(p); }, LONG_PRESS_MS);
        document.addEventListener("pointermove", onPressMove, true);
        document.addEventListener("pointerup", onPressEnd, true);
        document.addEventListener("pointercancel", onPressEnd, true);
        document.addEventListener("keydown", onPressKey);
    }

    function onPressKey(event) {
        if (event.key === "Escape") { cancelPress(); }
    }

    function onPressMove(event) {
        if (!press || event.pointerId !== press.pointerId) { return; }
        if (!press.dragging) {
            if (Math.abs(event.clientX - press.x) > 7 || Math.abs(event.clientY - press.y) > 7) { cancelPress(); }
            return;
        }
        event.preventDefault();
        moveGhost(event.clientX, event.clientY);
        autoScroll(event.clientY);
        markDropTarget(event.clientX, event.clientY);
    }

    function autoScroll(y) {
        var rect = els.draftList.getBoundingClientRect();
        if (y < rect.top + 36) { els.draftList.scrollTop -= 12; }
        else if (y > rect.bottom - 36) { els.draftList.scrollTop += 12; }
    }

    function activateDrag(p) {
        if (press !== p || p.dragging) { return; }
        p.dragging = true;
        clearTimeout(p.timer);
        document.body.classList.add("dragging");
        p.row.classList.add("drag-src");
        var ghost = document.createElement("div");
        ghost.className = "drag-ghost";
        var label = (p.d.kind === "card" ? "贴图 " : "文章 ") + pad(p.d.number);
        ghost.innerHTML = '<span class="badge ' + (p.d.kind === "card" ? "card" : "article") + '">' + label + '</span>' +
            '<span class="draft-title">' + esc(p.d.title) + '</span>';
        document.body.appendChild(ghost);
        p.ghost = ghost;
        moveGhost(p.x, p.y);
        markDropTarget(p.x, p.y);
    }

    function moveGhost(x, y) {
        if (!press || !press.ghost) { return; }
        press.ghost.style.left = Math.round(x + 14) + "px";
        press.ghost.style.top = Math.round(y - 26) + "px";
    }

    function clearDropMarks() {
        Array.prototype.forEach.call(document.querySelectorAll(".drop-before,.drop-after,.drop-date"), function (el) {
            el.classList.remove("drop-before", "drop-after", "drop-date");
        });
    }

    function markDropTarget(x, y) {
        clearDropMarks();
        var el = document.elementFromPoint(x, y);
        if (!el) { press.target = null; return; }

        var stashRow = el.closest(".stash-item");
        if (stashRow) {
            if (press.fromStash) { press.target = null; return; }
            stashRow.classList.add("drop-date");
            press.target = { stash: true, label: "移入存稿箱" };
            return;
        }

        var dateRow = el.closest(".date-item");
        if (dateRow) {
            dateRow.classList.add("drop-date");
            var dayIndex = Number(dateRow.dataset.index);
            var count = (S.dates[dayIndex] && S.dates[dayIndex].count) || 0;
            press.target = { dayIndex: dayIndex, index: count, label: "移到 " + (S.dates[dayIndex] ? S.dates[dayIndex].date.slice(5) : "这天") };
            return;
        }

        var draftRow = el.closest(".draft-item");
        if (draftRow && !press.fromStash && !S.stashMode) {
            var rect = draftRow.getBoundingClientRect();
            var after = y > rect.top + rect.height / 2;
            var index = Number(draftRow.dataset.index) + (after ? 1 : 0);
            draftRow.classList.add(after ? "drop-after" : "drop-before");
            press.target = { dayIndex: S.dayIndex, index: index, label: after ? "放到这篇下面" : "放到这篇上面" };
            return;
        }

        press.target = null;
    }

    function onPressEnd(event) {
        if (!press || event.pointerId !== press.pointerId) { return; }
        var p = press;
        var target = p.target;
        var fromDay = S.dayIndex;
        var fromIndex = p.d.index;
        var wasDragging = p.dragging;
        var fromStash = p.fromStash;
        cleanupPress();
        if (!wasDragging) { return; }
        dragSuppressUntil = Date.now() + 280;
        if (!target) { return; }
        if (fromStash) {
            if (target.dayIndex === undefined || target.dayIndex === null || target.dayIndex < 0) { return; }
            var day = S.dates[target.dayIndex];
            if (!day) { return; }
            stashToDateAt(day.date, target.index, fromIndex);
            return;
        }
        if (target.stash) { draftToStash(fromIndex); return; }
        commitMove(fromDay, fromIndex, target);
    }

    function cancelPress() {
        cleanupPress();
    }

    function cleanupPress() {
        if (!press) { return; }
        clearTimeout(press.timer);
        if (press.ghost && press.ghost.parentNode) { press.ghost.parentNode.removeChild(press.ghost); }
        if (press.row) { press.row.classList.remove("drag-src"); }
        clearDropMarks();
        document.body.classList.remove("dragging");
        document.removeEventListener("pointermove", onPressMove, true);
        document.removeEventListener("pointerup", onPressEnd, true);
        document.removeEventListener("pointercancel", onPressEnd, true);
        document.removeEventListener("keydown", onPressKey);
        press = null;
    }

    function commitMove(fromDay, fromIndex, target) {
        if (target.dayIndex === fromDay && (target.index === fromIndex || target.index === fromIndex + 1)) {
            setStatus("位置没有变化");
            return;
        }
        collectSafely().then(function (payload) {
            return hostCall("moveDraft", {
                fromDay: fromDay, fromIndex: fromIndex,
                toDay: target.dayIndex, toIndex: target.index,
                payload: payload
            });
        }).then(function (res) {
            applyState(res);
            setStatus(res.message || "已移动");
            toast(res.message || "已移动");
        }).catch(function (e) { toast(e.message, true); });
    }

    // ---------- 笔记面板与追溯链接 ----------
    // 笔记是稿子的旁注，未应用就切走要拦一下（hasUnappliedNotes）；
    // 笔记里提到的链接可以就地开一个内置浏览器看原文，不复用信源那套。

    var notesBaseline = "";
    var notesEditing = false;

    function hasUnappliedNotes() {
        return notesEditing && !$("notesPane").hidden && $("notesField").value !== notesBaseline;
    }

    function setNotesEditing(on) {
        notesEditing = on;
        $("notesPane").classList.toggle("editing", on);
        $("notesField").hidden = !on;
        $("notesFootView").hidden = on;
        $("notesFootEdit").hidden = !on;
        if (on) {
            $("notesLinks").hidden = true;
            $("notesProse").hidden = true;
            $("notesEmpty").hidden = true;
            $("notesField").focus();
        } else {
            renderNotesLinks();
        }
    }

    function enterNotesEdit() {
        if ($("notesPane").hidden) { return; }
        setNotesEditing(true);
    }

    function cancelNotesEdit() {
        if (!notesEditing) { return; }
        var dirty = $("notesField").value !== notesBaseline;
        $("notesField").value = notesBaseline;
        setNotesEditing(false);
        if (dirty) { toast("已放弃未应用的追溯改动"); }
    }

    function closeNotesPane() {
        closeNotesSite();
        if (notesEditing) {
            $("notesField").value = notesBaseline;
            setNotesEditing(false);
        }
        $("notesPane").hidden = true;
        $("main").classList.remove("with-notes");
        els.tools.querySelector('[data-tool="notes"]').setAttribute("aria-expanded", "false");
    }

    function showNotes() {
        if (!$("notesPane").hidden) { $("notesField").focus(); return; }
        var draft = S.draft;
        hostCall("notes").then(function (res) {
            if (S.draft !== draft || currentMode !== "work" || !$("notesPane").hidden) { return; }
            closeLibrary();
            closeFavorites();
            closePubPane();
            notesBaseline = $("notesField").value = res.text || "";
            setNotesEditing(false);
            $("notesPane").hidden = false;
            $("main").classList.add("with-notes");
            els.tools.querySelector('[data-tool="notes"]').setAttribute("aria-expanded", "true");
        }).catch(function (e) { toast(e.message, true); });
    }

    function applyNotes() {
        if (!hasUnappliedNotes()) { return; }
        var field = $("notesField");
        var controls = [field, $("btnNotesApply"), $("btnNotesCancel"), $("btnNotesClose")];
        controls.forEach(function (el) { el.disabled = true; });
        hostCall("saveNotes", { text: field.value }).then(function (res) {
            notesBaseline = field.value = res.draft.notes;
            S.draft.notes = res.draft.notes;
            setNotesEditing(false);
            markDirty();
            setStatus(res.message || "内部追溯已更新");
            toast(res.message || "内部追溯已更新");
        }).catch(function (e) { toast(e.message, true); }).finally(function () {
            controls.forEach(function (el) { el.disabled = false; });
        });
    }

    // ---------- 追溯链接：右侧内置浏览器看原文 ----------
    var notesLinkTimer = 0;
    var notesSiteOpen = false;
    var notesSiteRequest = 0;
    var notesSiteSize = null;
    var notesSiteNav = Promise.resolve();

    function noteLinkList(text) {
        var re = /https?:\/\/[^\s<>"'（）【】《》，。；：！？、]+/g;
        var src = String(text || "");
        var out = [], seen = {}, last = 0, m;
        var skip = /^(内部追溯|微信分享摘要|配图链接)$/;
        while ((m = re.exec(src)) !== null) {
            var block = src.slice(last, m.index);
            last = m.index + m[0].length;
            var url = m[0].replace(/[),.;]+$/, "");
            var lines = block.split(/\r?\n/).map(function (s) { return s.trim(); })
                .filter(function (s) { return s && !skip.test(s); });
            var label = lines.length ? lines[0] : "";
            var clause = "";
            for (var i = 1; i < lines.length; i++) {
                if (/^(条款|条号|引用)/.test(lines[i])) { clause = lines[i]; break; }
            }
            if (!clause) {
                var hit = label.match(/(?:条款|条号)[:：]\s*(.+)$/);
                if (hit) {
                    clause = "条款：" + hit[1].trim();
                    label = label.replace(hit[0], "").trim();
                }
            }
            if (seen[url]) { continue; }
            seen[url] = true;
            out.push({ url: url, label: (label || url).slice(0, 72), clause: clause.slice(0, 90) });
        }
        return out;
    }

    function notesProseLines(text, cardLabels) {
        var skip = /^(内部追溯|微信分享摘要|配图链接)$/;
        var out = [];
        String(text || "").split(/\r?\n/).forEach(function (raw) {
            var line = raw.trim();
            if (!line) { return; }
            if (skip.test(line)) { return; }
            if (/^https?:\/\//i.test(line)) { return; }
            if (cardLabels[line]) { return; }
            out.push(line);
        });
        return out;
    }

    function renderNotesProse(lines) {
        var box = $("notesProse");
        if (!box) { return; }
        box.innerHTML = "";
        if (!lines.length || notesEditing) { box.hidden = true; return; }
        lines.forEach(function (line) {
            var p = document.createElement("p");
            var m = line.match(/^([^｜\s]{1,10})｜(.+)$/);
            if (m) {
                var b = document.createElement("b");
                b.textContent = m[1];
                p.appendChild(b);
                p.appendChild(document.createTextNode("｜" + m[2]));
            } else {
                p.textContent = line;
            }
            box.appendChild(p);
        });
        box.hidden = false;
    }

    function renderNotesLinks() {
        var box = $("notesLinks");
        if (!box || !$("notesField")) { return; }
        var list = noteLinkList($("notesField").value);
        box.innerHTML = "";
        box.hidden = !list.length;
        list.forEach(function (item) {
            var b = document.createElement("button");
            b.type = "button";
            b.className = "notes-link";
            var host = item.url.replace(/^https?:\/\//, "").split("/")[0];
            b.innerHTML = '<span class="nl-label">' + esc(item.label) + '</span>' +
                (item.clause ? '<span class="nl-clause">' + esc(item.clause) + '</span>' : '') +
                '<span class="nl-host">' + esc(host) + '</span>';
            b.title = "在右侧打开原文：" + item.url;
            b.addEventListener("click", function () { openNotesSite(item.url); });
            box.appendChild(b);
        });
        var cardLabels = {};
        list.forEach(function (item) { cardLabels[item.label] = 1; });
        var lines = notesProseLines($("notesField").value, cardLabels);
        $("notesEmpty").hidden = list.length > 0 || lines.length > 0 || notesEditing;
        renderNotesProse(lines);
    }

    function scheduleNotesLinks() {
        window.clearTimeout(notesLinkTimer);
        notesLinkTimer = window.setTimeout(renderNotesLinks, 220);
    }

    function notesSiteRect() {
        var r = $("notesSiteSlot").getBoundingClientRect();
        return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    }

    function openNotesSite(url) {
        if (!url) { return; }
        var request = ++notesSiteRequest;
        notesSiteOpen = true;
        $("notesSite").hidden = false;
        $("notesPane").classList.add("site-mode");
        $("main").classList.add("note-site");
        $("notesSiteTitle").textContent = "正在打开原文…";
        $("main").classList.remove("site-wide");
        $("btnNotesSiteExpand").textContent = "展开";
        if (!notesSiteSize) {
            notesSiteSize = new ResizeObserver(function () {
                if (notesSiteOpen) { hostCall("sourceSiteRect", notesSiteRect()).catch(function () { }); }
            });
            notesSiteSize.observe($("notesSiteSlot"));
        }
        notesSiteNav = notesSiteNav.then(function () {
            if (!notesSiteOpen || request !== notesSiteRequest) { return; }
            var rect = notesSiteRect();
            rect.url = url;
            rect.timeout = 35000;
            return hostCall("sourceSiteOpen", rect, 45000).then(function (page) {
                if (request !== notesSiteRequest) { return; }
                $("notesSiteTitle").textContent = page.title || "原文";
            }).catch(function (e) {
                if (request !== notesSiteRequest) { return; }
                $("notesSiteTitle").textContent = "打开失败：" + e.message;
                toast("原文打开失败：" + e.message, true);
            });
        });
    }

    function closeNotesSite() {
        if (!notesSiteOpen) { return; }
        notesSiteOpen = false;
        notesSiteRequest++;
        if (notesSiteSize) { notesSiteSize.disconnect(); notesSiteSize = null; }
        $("notesSite").hidden = true;
        $("notesPane").classList.remove("site-mode");
        $("main").classList.remove("note-site", "site-wide");
        $("btnNotesSiteExpand").textContent = "展开";
        hostCall("sourceSiteClose").catch(function () { });
    }

    function toggleNotesSiteExpand() {
        if (!notesSiteOpen) { return; }
        var wide = $("main").classList.toggle("site-wide");
        $("btnNotesSiteExpand").textContent = wide ? "还原" : "展开";
        window.setTimeout(function () {
            if (notesSiteOpen) { hostCall("sourceSiteRect", notesSiteRect()).catch(function () { }); }
        }, 90);
    }

    // ---------- 排版素材库 ----------
    function openLibrary() {
        if (currentMode === "source") { setMode("work"); }
        closeFavorites();
        els.library.hidden = false;
        refreshLibrary().catch(function (e) { toast(e.message, true); });
    }

    function closeLibrary() { els.library.hidden = true; }

    // ---------- 文章收藏 ----------
    var favItems = [];

    function openFavorites() {
        if (currentMode === "source" || currentMode === "wx") { setMode("work"); }
        closeNotesPane();
        closeLibrary();
        $("favPane").hidden = false;
        $("btnFavOpen").setAttribute("aria-expanded", "true");
        refreshFavorites().catch(function (e) { toast(e.message, true); });
    }

    function closeFavorites() {
        if ($("favPane").hidden) { return; }
        $("favPane").hidden = true;
        $("btnFavOpen").setAttribute("aria-expanded", "false");
    }

    function toggleFavorites() {
        if ($("favPane").hidden) { openFavorites(); } else { closeFavorites(); }
    }

    function setFavItems(items) {
        favItems = items || [];
        $("favCount").textContent = favItems.length ? "共 " + favItems.length + " 篇" : "还没有收藏";
        var badge = $("favBadge");
        badge.textContent = favItems.length > 99 ? "99+" : String(favItems.length);
        badge.hidden = !favItems.length;
        renderFavorites();
    }

    function refreshFavorites() {
        return hostCall("favoriteState").then(function (res) {
            setFavItems(res.items);
        });
    }

    function renderFavorites() {
        var box = $("favList");
        box.innerHTML = "";
        if (!favItems.length) {
            box.innerHTML = '<p class="library-tip">还没有收藏。在左侧稿件上右键，选「收藏本篇」，觉得排版值得留的稿子就会出现在这里。</p>';
            return;
        }
        favItems.slice().reverse().forEach(function (item) {
            var el = document.createElement("div");
            el.className = "fav-item";
            var kind = item.kind === "card" ? "贴图" : "文章";
            el.innerHTML = '<div class="fav-title">' + esc(item.title) + '</div>' +
                '<div class="fav-meta">' + esc((item.date || "") + " · " + kind + " · 收藏于 " + (item.savedAt || "")) + '</div>' +
                (item.excerpt ? '<div class="fav-excerpt">' + esc(item.excerpt) + '</div>' : '') +
                '<div class="fav-actions"><button type="button" data-act="preview">预览</button>' +
                '<button type="button" data-act="copy">复制排版</button>' +
                '<button type="button" data-act="delete">移除收藏</button></div>';
            el.querySelector('[data-act="preview"]').addEventListener("click", function () { previewFavorite(item); });
            el.querySelector('[data-act="copy"]').addEventListener("click", function () { copyFavorite(item); });
            el.querySelector('[data-act="delete"]').addEventListener("click", function () { deleteFavorite(item); });
            box.appendChild(el);
        });
    }

    function previewFavorite(item) {
        hostCall("favoritePreview", { index: item.index }).then(function (res) {
            openPreview("收藏预览 · " + (res.title || item.title), res.html);
        }).catch(function (e) { toast(e.message, true); });
    }

    function copyFavorite(item) {
        hostCall("favoriteCopy", { index: item.index }).then(function (res) {
            return hostCall("copyRich", { payload: { html: res.html, text: res.text } });
        }).then(function (res) {
            setStatus(res.message || "已复制排版");
            toast(res.message || "已复制排版");
        }).catch(function (e) { toast(e.message, true); });
    }

    function deleteFavorite(item) {
        openModal({
            title: "移除收藏",
            html: '<p class="hint">把《' + esc(item.title) + '》从收藏里移出？稿件本身不受影响。</p>',
            buttons: [
                { label: "取消", action: function (close) { close(); } },
                {
                    label: "移除", kind: "danger", action: function (close) {
                        hostCall("favoriteDelete", { index: item.index }).then(function (res) {
                            close();
                            setFavItems(res.items);
                            toast("已移除收藏");
                        }).catch(function (e) { toast(e.message, true); });
                    }
                }
            ]
        });
    }

    function favoriteDraft(index) {
        if (!S.ready || !S.day) { return; }
        if (index === S.draftIndex) { return doFavorite(); }
        return collectSafely().then(function (payload) {
            return hostCall("selectDraft", { index: index, payload: payload });
        }).then(function (res) {
            applyState(res);
            return doFavorite();
        }).catch(function (e) { toast(e.message, true); });
    }

    function doFavorite() {
        if (!S.draft) { return Promise.resolve(false); }
        return saveDraft().then(function (ok) {
            if (!ok) { return; }
            return hostCall("favoriteAdd").then(function (res) {
                setFavItems(res.items);
                toast(res.message || "已收藏");
            });
        }).catch(function (e) { toast(e.message, true); });
    }

    // ---------- 公众号平台（每个页签一份内置浏览器，切换只换显示，不重新导航） ----------
    var wxOpen = false, wxTimer = 0, wxSeq = 0, wxTabSeq = 0;
    var wxTabs = [];
    var wxActive = 0;
    var WX_TAB_LIMIT = 6;

    function wxRect() {
        var body = $("wxBody");
        var r = body.getBoundingClientRect();
        return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    }

    function withWxRect(params) {
        var r = wxRect();
        params.x = r.x; params.y = r.y; params.w = r.w; params.h = r.h;
        return params;
    }

    function sendWxRect() {
        if (!wxOpen) { return; }
        var tab = wxTabs[wxActive];
        // 正在打开的页签也要跟着窗口走，不然加载完还停在打开那一刻的旧尺寸上。
        if (!tab || !tab.attached) { return; }
        var r = wxRect();
        if (r.w < 10 || r.h < 10) { return; }
        hostCall("sourceWxTabRect", { id: tab.id, x: r.x, y: r.y, w: r.w, h: r.h }).catch(function () { });
    }

    function tabTitleOf(url) {
        try {
            var u = new URL(url);
            if (u.hostname === "mp.weixin.qq.com") { return "公众号平台"; }
            return u.hostname;
        } catch (e) { return "新标签"; }
    }

    function renderWxTabs() {
        var list = $("wxTabList");
        list.innerHTML = "";
        wxTabs.forEach(function (tab, i) {
            var el = document.createElement("div");
            el.className = "wx-tab" + (i === wxActive ? " is-on" : "");
            el.title = tab.url || "还没输入网址";
            el.innerHTML = '<span class="wx-tab-name">' + esc(tab.title || "新标签") +
                '</span><span class="wx-tab-x" data-close="' + i + '" title="关闭这个标签">×</span>';
            el.addEventListener("click", function (event) {
                var x = event.target.closest ? event.target.closest("[data-close]") : null;
                if (x) { closeWxTab(Number(x.getAttribute("data-close"))); return; }
                activateWxTab(i);
            });
            list.appendChild(el);
        });
    }

    function applyWxInfo(tab, info) {
        if (!tab || !info) { return; }
        if (info.url && /^https?:/i.test(String(info.url)) && info.url !== tab.url) { tab.url = String(info.url); }
        var title = String(info.title || "");
        if (title && title !== tab.title) { tab.title = title.length > 22 ? title.slice(0, 22) : title; }
    }

    // 新建页签实例：只在首次打开时调用，之后切换都不再导航。
    // 结果只回填到这个页签自己身上；管界面（网址栏、提示）时再看它是不是当前页签。
    function openWxTabInstance(tab) {
        if (tab.opening) { return; }
        tab.opening = true;
        tab.opened = false;
        tab.attached = true;
        if (tab === wxTabs[wxActive]) { $("wxHint").textContent = tab.url ? "正在打开…" : "输入网址后点「前往」"; }
        hostCall("sourceWxTabOpen", withWxRect({ id: tab.id, url: tab.url || "", timeout: 40000 }), 50000)
            .then(function (info) {
                tab.opening = false;
                tab.opened = true;
                applyWxInfo(tab, info);
                renderWxTabs();
                if (!wxOpen || tab !== wxTabs[wxActive]) { return; }
                $("wxUrl").value = tab.url || "";
                $("wxHint").textContent = tab.url ? "已打开" : "输入网址后点「前往」";
            })
            .catch(function (e) {
                tab.opening = false;
                tab.opened = false;
                tab.attached = false;
                renderWxTabs();
                if (!wxOpen || tab !== wxTabs[wxActive]) { return; }
                $("wxHint").textContent = "打开失败：" + e.message + "（点一下这个页签重试）";
            });
    }

    function activateWxTab(i) {
        if (!wxOpen || i < 0 || i >= wxTabs.length) { return; }
        wxActive = i;
        var tab = wxTabs[i];
        renderWxTabs();
        $("wxUrl").value = tab.url || "";
        if (!tab.opened) {
            // 正在加载的页签也要显示到最前面：否则上一层还留着上一个页签，
            // 内容和交互都是上一个页签的，看起来像新页签没打开。
            if (tab.opening) {
                $("wxHint").textContent = "正在打开…";
                hostCall("sourceWxTabShow", withWxRect({ id: tab.id }), 20000).catch(function () { });
                return;
            }
            openWxTabInstance(tab);
            return;
        }
        $("wxHint").textContent = "正在切换…";
        hostCall("sourceWxTabShow", withWxRect({ id: tab.id }), 20000)
            .then(function (info) {
                applyWxInfo(tab, info);
                renderWxTabs();
                if (!wxOpen || tab !== wxTabs[wxActive]) { return; }
                $("wxUrl").value = tab.url || "";
                $("wxHint").textContent = "已切换";
            })
            .catch(function (e) {
                // 实例已经不在了：当成没打开过，点一下就能重开，不再留一片白。
                tab.opened = false;
                tab.attached = false;
                renderWxTabs();
                if (!wxOpen || tab !== wxTabs[wxActive]) { return; }
                $("wxHint").textContent = "这个页签已经失效，重新点一下会重开（" + e.message + "）";
            });
    }

    function addWxTab(url) {
        if (wxTabs.length >= WX_TAB_LIMIT) { toast("最多同时开 " + WX_TAB_LIMIT + " 个页签，先关掉一个", true); return; }
        // 编号带时间戳：界面刷新（Ctrl+F5）后计数器会从 1 重新数，只靠 t1、t2 会和主程序里
        // 还挂着的旧实例撞号，开页签时报「页签编号重复」。
        var tab = { id: "t" + Date.now().toString(36) + "-" + (++wxTabSeq), title: url ? tabTitleOf(url) : "新标签", url: url || "", opened: false };
        wxTabs.push(tab);
        wxActive = wxTabs.length - 1;
        renderWxTabs();
        $("wxUrl").value = tab.url || "";
        if (wxOpen) { openWxTabInstance(tab); }
    }

    // 页面自己开的空白窗口（公众号后台草稿箱点标题就是这条路）：实例已经在主程序那边建好、
    // 并且把 window.open 的窗口接管过去了，这里只补一行页签。不能再走 openWxTabInstance，
    // 那会用同一个编号重建实例，把已经接管的窗口顶掉，页签又变回空白。
    function adoptWxPopupTab(id) {
        if (!id) { return; }
        if (wxTabs.length >= WX_TAB_LIMIT) {
            toast("最多同时开 " + WX_TAB_LIMIT + " 个页签，新开的草稿页先不显示了，关掉一个再点标题", true);
        }
        var tab = { id: id, title: "草稿编辑", url: "", opened: true, attached: true };
        wxTabs.push(tab);
        wxActive = wxTabs.length - 1;
        renderWxTabs();
        $("wxUrl").value = "";
        if (!wxOpen) { return; }
        $("wxHint").textContent = "正在打开…";
        hostCall("sourceWxTabShow", withWxRect({ id: id }), 20000)
            .then(function (info) {
                applyWxInfo(tab, info);
                renderWxTabs();
                if (!wxOpen || tab !== wxTabs[wxActive]) { return; }
                $("wxUrl").value = tab.url || "";
                $("wxHint").textContent = tab.url ? "已打开" : "输入网址后点「前往」";
            })
            .catch(function (e) {
                tab.opened = false;
                tab.attached = false;
                renderWxTabs();
                if (wxOpen && tab === wxTabs[wxActive]) { $("wxHint").textContent = "这个页签已经失效（" + e.message + "）"; }
            });
    }

    function closeWxTab(i) {        var tab = wxTabs[i];
        if (!tab) { return; }
        // 不管开没开成功都要通知主程序：失败留下的实例要拆掉，否则白块会一直盖在页面上。
        hostCall("sourceWxTabClose", { id: tab.id }).catch(function () { });
        wxTabs.splice(i, 1);
        if (wxActive > i) { wxActive--; }
        if (wxActive >= wxTabs.length) { wxActive = wxTabs.length - 1; }
        if (!wxTabs.length) { renderWxTabs(); setMode("work"); return; }
        activateWxTab(wxActive);
    }

    function goWxUrl() {
        if (!wxOpen) { return; }
        var raw = $("wxUrl").value.trim();
        if (!raw) { return; }
        var url = /^https?:\/\//i.test(raw) ? raw : "https://" + raw.replace(/^\/+/, "");
        var tab = wxTabs[wxActive];
        if (!tab) { return; }
        tab.url = url;
        if (tab.title === "新标签" || !tab.title) { tab.title = tabTitleOf(url); }
        if (!tab.opened) { openWxTabInstance(tab); return; }
        var seq = ++wxSeq;
        $("wxHint").textContent = "正在打开…";
        hostCall("sourceWxTabGo", withWxRect({ id: tab.id, url: url, timeout: 40000 }), 50000)
            .then(function (info) {
                if (!wxOpen || seq !== wxSeq) { return; }
                applyWxInfo(tab, info);
                renderWxTabs();
                $("wxUrl").value = tab.url || "";
                $("wxHint").textContent = "已打开";
            })
            .catch(function (e) {
                if (wxOpen && seq === wxSeq) { $("wxHint").textContent = "打开失败：" + e.message; }
            });
    }

    function enterWx() {
        wxOpen = true;
        if (!wxTabs.length) { addWxTab("https://mp.weixin.qq.com/"); }
        else { activateWxTab(wxActive); }
        clearInterval(wxTimer);
        wxTimer = setInterval(sendWxRect, 500);
        setTimeout(sendWxRect, 60);
    }

    // 切走时只隐藏，页签实例和页面状态都留着，切回来直接显示。
    function leaveWx() {
        if (!wxOpen) { return; }
        wxOpen = false;
        clearInterval(wxTimer);
        wxTimer = 0;
        $("wxHint").textContent = "";
        hostCall("sourceWxTabHideAll").catch(function () { });
    }

    function openWxPane() {
        if (wxOpen) { activateWxTab(wxActive); return; }
        closeNotesPane();
        closeFavorites();
        closeLibrary();
        if (siteOpen) { closeSitePane(); }
        setMode("wx");
    }

    function closeWxPane() {
        setMode("work");
    }

    function reloadWxPane() {
        if (!wxOpen) { toast("先打开公众号平台", true); return; }
        var tab = wxTabs[wxActive];
        if (!tab || !tab.opened) { toast("这个页签还没有网址", true); return; }
        $("wxHint").textContent = "正在重新加载…";
        hostCall("sourceWxTabReload", { id: tab.id }).then(function () {
            $("wxHint").textContent = "已重新加载";
        }).catch(function (e) { $("wxHint").textContent = "重载失败：" + e.message; });
    }

    // 排版素材库是唯一不随主快照下发的东西（条目多，按需拉），所以它有自己的入口。
    // 反过来说，S.library / S.libraryCount 只有这一个写入点：谁要改素材库，一律调这里，
    // 别再在各处直接赋值——两条入口各写一半，迟早出现"条数变了、列表没变"。
    // items 传空表示"只更新条数，列表沿用现状"（主快照就属于这种）。
    function setLibrary(items, count) {
        if (items) { S.library = items; }
        S.libraryCount = count || 0;
        els.libCount.textContent = "共 " + S.libraryCount + " 条";
    }

    function refreshLibrary() {
        return hostCall("libraryState").then(function (res) {
            setLibrary(res.items || [], res.count || 0);
            renderLibrary();
            updateCrumb();
        });
    }

    var THUMB_STYLE = ":host{display:block;all:initial;font:13px/1.5 'Microsoft YaHei UI','Microsoft YaHei',sans-serif;color:#333;background:#fff;}"
        + ":host *{max-width:100%!important;}"
        + ":host img{max-width:100%!important;height:auto!important;}"
        + ":host p{margin:0 0 4px;}";

    function renderLibrary() {
        els.libList.innerHTML = "";
        if (!S.library.length) {
            els.libList.innerHTML = '<p class="rail-empty">还没有收藏的排版。先复制一段秀米排版，再点「提取剪贴板」。</p>';
            els.btnLibMerge.disabled = true;
            return;
        }
        S.library.slice().reverse().forEach(function (item) {
            var card = document.createElement("div");
            card.className = "lib-item";
            card.dataset.index = item.index;

            var thumb = document.createElement("div");
            thumb.className = "lib-thumb";
            thumb.title = "点击查看完整预览";

            var host = document.createElement("div");
            host.className = "lib-thumb-host";
            thumb.appendChild(host);
            var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : null;
            if (root) {
                root.innerHTML = "<style>" + THUMB_STYLE + "</style>" + (item.html || "");
            } else {
                host.innerHTML = item.html || "";
            }
            if (!String(item.html || "").trim()) {
                thumb.innerHTML = '<span class="lib-thumb-empty">无排版内容</span>';
            }
            var veil = document.createElement("span");
            veil.className = "lib-thumb-veil";
            thumb.appendChild(veil);
            thumb.addEventListener("click", function () { previewAsset(item.index); });

            var bar = document.createElement("div");
            bar.className = "lib-bar";
            bar.innerHTML = '<input type="checkbox" class="lib-check"><span class="lib-name">' + esc(item.name) + '</span>';
            var check = bar.querySelector(".lib-check");
            check.addEventListener("change", function () {
                card.classList.toggle("selected", check.checked);
                updateMergeButton();
            });
            bar.querySelector(".lib-name").addEventListener("dblclick", function () { previewAsset(item.index); });

            var actions = document.createElement("span");
            actions.className = "lib-actions";
            actions.innerHTML = '<button type="button" data-act="insert">插入</button>' +
                '<button type="button" data-act="preview">预览</button>' +
                '<button type="button" data-act="rename">改名</button>' +
                '<button type="button" data-act="delete" class="danger">删除</button>';
            actions.querySelector('[data-act="insert"]').addEventListener("click", function () { insertAsset(item.index); });
            actions.querySelector('[data-act="preview"]').addEventListener("click", function () { previewAsset(item.index); });
            actions.querySelector('[data-act="rename"]').addEventListener("click", function () { renameAsset(item.index, item.name); });
            actions.querySelector('[data-act="delete"]').addEventListener("click", function () { deleteAsset(item.index, item.name); });

            thumb.appendChild(actions);
            card.appendChild(thumb);
            card.appendChild(bar);
            els.libList.appendChild(card);
        });
        updateMergeButton();
    }

    function checkedIndices() {
        var rows = els.libList.querySelectorAll(".lib-item");
        var list = [];
        Array.prototype.forEach.call(rows, function (row) {
            var box = row.querySelector(".lib-check");
            if (box && box.checked) { list.push(Number(row.dataset.index)); }
        });
        return list;
    }

    function updateMergeButton() {
        els.btnLibMerge.disabled = checkedIndices().length < 2;
    }

    function captureAsset() {
        hostCall("libraryCapture").then(function (res) {
            if (!res.count) { toast("剪贴板里没有可收藏的排版块。", true); return; }
            if (res.count === 1) {
                return hostCall("libraryCaptureSave", { id: res.id, indices: [0], combine: false, name: els.libName.value })
                    .then(function (state) {
                        applyLibraryState(state);
                        els.libName.value = "";
                    });
            }
            return pickLayoutBlocks(res.candidates, false).then(function (choice) {
                if (!choice) { return null; }
                return hostCall("libraryCaptureSave", {
                    id: res.id, indices: choice.indices, combine: choice.combine, name: els.libName.value
                }).then(function (state) {
                    applyLibraryState(state);
                    els.libName.value = "";
                });
            });
        }).catch(function (e) { toast(e.message, true); });
    }

    function applyLibraryState(state) {
        if (!state) { return; }
        setLibrary(state.items || [], state.count || 0);
        renderLibrary();
        updateCrumb();
        if (state.message) { toast(state.message); }
    }

    function mergeAssets() {
        var indices = checkedIndices();
        if (indices.length < 2) { toast("请至少勾选 2 个素材。", true); return; }
        hostCall("libraryMerge", { indices: indices, name: els.libName.value }).then(function (state) {
            applyLibraryState(state);
            els.libName.value = "";
        }).catch(function (e) { toast(e.message, true); });
    }

    function insertAsset(index) {
        if (!S.draft || S.draft.kind === "card") { toast("贴图稿件不支持插入排版素材。", true); return; }
        hostCall("libraryInsert", { index: index }).then(function (res) {
            return frameCall("selectedText").then(function (text) {
                return frameCall("applyAsset", [res.html, text || ""]);
            });
        }).then(function () {
            markDirty();
            toast("已插入排版素材");
        }).catch(function (e) { toast(e.message, true); });
    }

    function previewAsset(index) {
        hostCall("libraryPreview", { index: index }).then(function (res) {
            openPreview("素材预览 · " + res.name, res.html);
        }).catch(function (e) { toast(e.message, true); });
    }

    function renameAsset(index, current) {
        var m = openModal({
            title: "重命名素材",
            html: '<div class="field"><label>素材名称</label><input id="assetName" type="text" maxlength="90" value="' + esc(current) + '"></div>',
            buttons: [
                { label: "取消", action: function (close) { close(); } },
                {
                    label: "确定", kind: "primary", action: function (close) {
                        var name = m.root.querySelector("#assetName").value.trim();
                        if (!name) { toast("请输入素材名称。", true); return; }
                        hostCall("libraryRename", { index: index, name: name }).then(function (state) {
                            applyLibraryState(state);
                            close();
                        }).catch(function (e) { toast(e.message, true); });
                    }
                }
            ]
        });
        var input = m.root.querySelector("#assetName");
        input.focus();
        input.select();
    }

    function deleteAsset(index, name) {
        confirmDialog("删除素材", "确定从素材库删除「" + name + "」？", "删除").then(function (ok) {
            if (!ok) { return; }
            hostCall("libraryDelete", { index: index }).then(function (state) {
                applyLibraryState(state);
                toast("已删除素材");
            }).catch(function (e) { toast(e.message, true); });
        });
    }

    function pickLayoutBlocks(labels, mergeOnly) {
        return new Promise(function (resolve) {
            var rows = labels.map(function (label, i) {
                return '<label class="check-item"><input type="checkbox" value="' + i + '"><span>' + pad(i + 1) + "　" + esc(label) + '</span></label>';
            }).join("");
            var m = openModal({
                title: mergeOnly ? "合并排版" : "选择要收藏的排版块",
                html: '<p class="hint">' + (mergeOnly ? "勾选需要组合的素材，按列表顺序合并成一个新样板。" : "勾选排版块，可以分别收藏，也可以合并为一个样板。") + '</p>' +
                    '<div class="check-list" id="layoutChecks">' + rows + '</div>',
                buttons: [
                    {
                        label: "全选", left: true, action: function () {
                            Array.prototype.forEach.call(m.root.querySelectorAll("#layoutChecks input"), function (b) { b.checked = true; });
                        }
                    },
                    { label: "取消", action: function (close) { close(); resolve(null); } },
                    {
                        label: mergeOnly ? "合并收藏" : "分别收藏", kind: mergeOnly ? "" : "primary", action: function (close) {
                            var indices = collectChecked();
                            if (indices.length < 1) { toast("至少勾选 1 个排版块。", true); return; }
                            if (mergeOnly && indices.length < 2) { toast("至少勾选 2 个素材。", true); return; }
                            close(); resolve({ indices: indices, combine: mergeOnly ? true : false });
                        }
                    }
                ].concat(mergeOnly ? [] : [{
                    label: "合并收藏", kind: "primary", action: function (close) {
                        var indices = collectChecked();
                        if (indices.length < 2) { toast("合并收藏至少勾选 2 个排版块。", true); return; }
                        close(); resolve({ indices: indices, combine: true });
                    }
                }])
            });
            function collectChecked() {
                var list = [];
                Array.prototype.forEach.call(m.root.querySelectorAll("#layoutChecks input"), function (b) {
                    if (b.checked) { list.push(Number(b.value)); }
                });
                return list.sort(function (a, b) { return a - b; });
            }
        });
    }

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
    // ---------- 信源页：状态、线索流、详情 ----------
    // 这里是信源面板的共享底座：一份状态、一次加载、一张卡片、一个详情面板。
    // 台账（06-source-ledger.js）、列表与站点卡片（06-source-views.js）、
    // 站点内嵌浏览器（同 views）、全局绑定（10-wire.js）都靠这里的函数。
    // 十个分片共享一个闭包，函数声明全部提升，所以文件顺序不决定调用顺序。

    // ---------- 信源页 ----------
    var srcView = "all";
    var srcDays = 7;
    var srcData = null;
    var srcItems = [];
    var srcTopics = [];
    var srcSites = [];
    var srcStatus = {};
    var srcSources = [];
    var srcInspect = [];
    var srcSelected = null;
    var srcSite = null;
    var srcSitePage = null;
    var srcShowChecks = false;
    var currentMode = "work";

    function stateStyle(state) {
        switch (state) {
            case "官方更新": return { label: "可写", bar: "#2E8B6F", ink: "#19664F", cap: "打开原文" };
            case "官方资料": return { label: "资料", bar: "#9A8F70", ink: "#6B6150", cap: "打开原文" };
            case "补证待核": case "手动补录": return { label: "待核", bar: "#C9832B", ink: "#8A5A12", cap: "查看补证链接" };
            case "待核线索": return { label: "待核", bar: "#C9832B", ink: "#8A5A12", cap: "查看官方微博" };
            case "读取失败": case "正文读取失败": return { label: "异常", bar: "#C0483C", ink: "#A03A2F", cap: "查看补证链接" };
            case "建立基线": return { label: "基线", bar: "#7C8B86", ink: "#54645F", cap: "查看补证链接" };
            case "官方入口": return { label: "官方入口", bar: "#2E8B6F", ink: "#19664F", cap: "打开官方入口" };
            case "入口待核": return { label: "入口待核", bar: "#C9832B", ink: "#8A5A12", cap: "查看补证链接" };
            case "已过期": return { label: "已过期", bar: "#8C918C", ink: "#6E6E6E", cap: "打开原文" };
            case "未见更新": return { label: "未见更新", bar: "#AEBAB5", ink: "#54645F", cap: "打开入口" };
            default: return { label: state || "", bar: "#AEBAB5", ink: "#54645F", cap: "查看补证链接" };
        }
    }

    function setMode(mode) {
        var isSrc = mode === "source";
        var isWx = mode === "wx";
        var isHj = mode === "collections";
        currentMode = isWx ? "wx" : (isSrc ? "source" : (isHj ? "collections" : "work"));
        $("main").className = isWx ? "main is-wx"
            : (isSrc ? "main is-source"
                : (isHj ? "main is-hj" : "main" + ($("notesPane").hidden ? "" : " with-notes")));
        $("rail").hidden = isSrc || isWx || isHj;
        $("stage").hidden = isSrc || isWx || isHj;
        $("sourcePage").hidden = !isSrc;
        $("wxPage").hidden = !isWx;
        $("hjPage").hidden = !isHj;
        if (!isSrc) { closeSitePane(); }
        // 顶栏分两组：左边「页签｜收藏文章｜标题」三个视图固定不动；
        // 右边「手机端/电脑端 + 保存/素材库/复制…」是工作台专属，公众号平台下整组收起。
        // 右边这组排在末尾且靠右，收起不会推动左边的元素。
        $("deviceSwitch").style.display = (isWx || isHj) ? "none" : "";
        $("workActions").style.display = (isWx || isHj) ? "none" : "";
        $("btnFavOpen").hidden = false;
        $("tabSource").className = "mode-tab" + (isSrc ? " is-on" : "");
        $("tabSource").setAttribute("aria-selected", isSrc ? "true" : "false");
        $("tabWork").className = "mode-tab" + (!isSrc && !isWx && !isHj ? " is-on" : "");
        $("tabWork").setAttribute("aria-selected", !isSrc && !isWx && !isHj ? "true" : "false");
        $("tabWx").className = "mode-tab" + (isWx ? " is-on" : "");
        $("tabWx").setAttribute("aria-selected", isWx ? "true" : "false");
        $("tabHj").className = "mode-tab" + (isHj ? " is-on" : "");
        $("tabHj").setAttribute("aria-selected", isHj ? "true" : "false");
        if (isWx) {
            closeNotesPane();
            closeFavorites();
            closeLibrary();
            closePubPane();
            enterWx();
        } else {
            leaveWx();
        }
        if (isSrc) {
            closeNotesPane();
            closeFavorites();
            closeLibrary();
            closePubPane();
            loadSourceData();
        } else if (isHj) {
            closeNotesPane();
            closeFavorites();
            closeLibrary();
            closePubPane();
            hjLoad();
        } else if (!isWx) {
            setStatus("就绪");
        }
    }

    function normItem(it, kind) {
        return {
            kind: kind,
            title: it.title || (it.column ? (it.publisher + " · " + it.column) : (it.publisher || "(无标题)")),
            publisher: it.publisher || "",
            state: it.state || "",
            published: it.published || "",
            date: it.date || "",
            url: it.url || it.listUrl || "",
            note: it.note || it.summary || it.detail || "",
            excerpt: it.excerpt || "",
            expires: it.expires || "",
            deadlineVersion: it.deadlineVersion || 0,
            deadlines: Array.isArray(it.deadlines) ? it.deadlines : [],
            deadlineReview: !!it.deadlineReview,
            isLead: !!it.isLead,
            column: it.column || "",
            columnKey: it.columnKey || "",
            columnWhy: it.columnWhy || "",
            checkedAt: it.checkedAt || "",
            channels: it.channels || null,
            site: it.site || null,
            key: it.key || it.url || it.listUrl || (kind + "|" + (it.title || ""))
        };
    }

    function dedupe(items) {
        var map = {};
        var out = [];
        items.forEach(function (it) {
            var key = it.url || it.key || it.title;
            var old = map[key];
            if (!old) { map[key] = it; out.push(it); return; }
            if (!old.published && it.published) { old.published = it.published; }
            if (!old.note && it.note) { old.note = it.note; }
            if (!old.publisher && it.publisher) { old.publisher = it.publisher; }
            if (it.deadlineVersion > old.deadlineVersion) {
                old.deadlineVersion = it.deadlineVersion;
                old.expires = it.expires;
                old.deadlines = it.deadlines;
                old.deadlineReview = it.deadlineReview;
            } else if (!old.deadlineVersion && !old.expires && it.expires) { old.expires = it.expires; }
            if (stateStyle(old.state).label !== "可写" && stateStyle(it.state).label === "可写") { old.state = it.state; }
        });
        return out;
    }

    function loadSourceData() {
        var days = parseInt($("srcRange").value, 10) || 7;
        srcDays = days;
        hostCall("sourceRange", { days: days }, 20000).then(function (res) {
            srcData = res || {};
            if (srcData.columns && srcData.columns.length) { srcColumns = srcData.columns; renderColumnNav(); }
            if (srcData.columnsError && !srcColumnsError) { srcColumnsError = srcData.columnsError; }
            srcInspect = (srcData.inspect || []).filter(function (it) { return it; });
            srcSources = (srcData.sources || []).filter(function (it) { return it && it.name; });
            srcStatus = {};
            (srcData.siteStatus || []).forEach(function (st) { if (st && st.profile) { srcStatus[st.profile] = st; } });
            srcTopics = (srcData.topics || []).filter(function (it) { return it; }).map(function (it) { return normItem(it, "topic"); });
            var items = [];
            (srcData.subscribe || []).forEach(function (it) { if (it) { items.push(normItem(it, "sub")); } });
            (srcData.extra || []).forEach(function (it) { if (it) { items.push(normItem(it, "extra")); } });
            srcItems = dedupe(items);
            fillPublishers();
            renderFeed();
            loadSourceSites();
        }).catch(function (e) {
            $("srcFeed").innerHTML = '<p class="src-empty">读取失败：' + esc(e.message) + '</p>';
        });
    }

    function fillPublishers() {
        var sel = $("srcPublisher");
        var keep = sel.value;
        sel.innerHTML = '<option value="">全部发布者</option>';
        var seen = {};
        srcSources.forEach(function (s) {
            if (seen[s.name]) { return; }
            seen[s.name] = 1;
            var op = document.createElement("option");
            op.value = s.name;
            op.textContent = s.name;
            sel.appendChild(op);
        });
        sel.value = seen[keep] ? keep : "";
    }

    function loadSourceSites() {
        hostCall("sourceSites").then(function (list) {
            srcSites = (list || []).filter(function (s) { return s && s.name; });
            if (srcView === "sites") { renderFeed(); }
        }).catch(function () { });
    }

    function clearMetrics() {
        ["mWrite", "mPending", "mMaterial", "mPatrol"].forEach(function (id) {
            var el = $(id);
            el.textContent = "";
            el.style.color = "#54645F";
        });
    }

    function addLabel(text, section) {
        var el = document.createElement("div");
        el.className = "src-label" + (section ? " section" : "");
        el.textContent = text;
        $("srcFeed").appendChild(el);
    }

    function renderFeed() {
        var feed = $("srcFeed");
        if (!feed) { return; }
        feed.innerHTML = "";
        var isAll = srcView === "all";
        var isSites = srcView === "sites";
        $("srcRange").style.display = isAll ? "" : "none";
        $("srcQuick").style.display = isAll ? "" : "none";
        $("srcPublisher").style.display = isAll ? "" : "none";
        $("btnSrcExtra").style.display = isAll ? "" : "none";
        $("btnSrcCheck").style.display = isSites ? "" : "none";
        var btns = document.querySelector("#sourcePage .src-btns");
        if (btns) { btns.style.flexBasis = isAll ? "100%" : "auto"; }
        ["mWrite", "mPending", "mMaterial", "mPatrol"].forEach(function (id) {
            $(id).style.display = isAll ? "" : "none";
        });
        if (srcView === "all") { renderSource(); }
        else if (srcView === "topics") { renderTopics(); }
        else if (srcView === "manage") { renderManage(); }
        else if (srcView === "sites") { renderSites(); }
        else if (srcView === "ledger") { renderLedger(); }
        else if (srcView === "columns") { renderColumns(); }
    }


    function makeCard(it, compact, track) {
        var style = stateStyle(it.state);
        var card = document.createElement("div");
        card.className = "src-card" + (compact ? " is-compact" : "");
        card.style.setProperty("--bar", style.bar);
        card.setAttribute("role", "button");
        card.setAttribute("aria-label", "查看 " + it.title);
        var title = document.createElement("div");
        title.className = "src-card-title";
        title.textContent = it.title;
        card.appendChild(title);
        var stateLabel = it.stateLabel || style.label;
        var colName = it.columnKey ? columnName(it.columnKey) : "";
        var metaText = [it.publisher, colName, stateLabel, it.published || it.checkedAt].filter(function (v) { return v; }).join("  ·  ");
        if (!it.published && !it.checkedAt && it.date && it.date !== today()) { metaText += (metaText ? "  ·  " : "") + "收录 " + it.date.slice(5); }
        if (confirmedExpiry(it)) { metaText += (metaText ? "  ·  " : "") + "有效期至 " + it.expires.slice(5); }
        else if (it.deadlineReview || (!it.deadlineVersion && it.expires)) { metaText += (metaText ? "  ·  " : "") + "时限待核"; }
        if (metaText) {
            var meta = document.createElement("div");
            meta.className = "src-card-meta";
            meta.style.color = style.ink;
            meta.textContent = metaText;
            card.appendChild(meta);
        }
        if (!compact && it.note) {
            var note = document.createElement("div");
            note.className = "src-card-note";
            note.textContent = String(it.note).replace(/\s+/g, " ");
            card.appendChild(note);
        }
        card.addEventListener("click", function () {
            if (it.kind === "site" && it.site) { selectItem(it, card); openSitePane(it.site); }
            else { selectItem(it, card); }
        });
        $("srcFeed").appendChild(card);
    }

    function resetSelection() {
        Array.prototype.forEach.call($("srcFeed").children, function (el) {
            if (el.className && el.className.indexOf("src-card") === 0) { el.className = el.className.replace(" is-on", ""); }
        });
    }

    function showDetailEmpty() {
        srcSelected = null;
        srcSite = null;
        srcSitePage = null;
        resetSelection();
        $("dStatus").textContent = "";
        $("dStatus").style.color = "#19664F";
        $("dTitle").textContent = "选一条消息";
        $("dDates").textContent = "";
        $("dActions").hidden = true;
        $("dToDraft").hidden = true;
        $("dText").textContent = "查看发布者、原文和需要补证的地方。";
        $("dPick").hidden = true;
        $("dEvidence").hidden = true;
        $("dSite").hidden = true;
    }

    function selectItem(it, card) {
        srcSelected = it;
        srcSite = null;
        srcSitePage = null;
        resetSelection();
        if (card) { card.className = "src-card is-on"; }
        var style = stateStyle(it.state);
        $("dStatus").textContent = it.stateLabel || it.state || style.label;
        $("dStatus").style.color = style.ink;
        $("dTitle").textContent = it.title || "";
        var pubLabel = it.published ? "发布 " + it.published : (it.date ? "发布日期待核" : "");
        $("dDates").textContent = [it.publisher, pubLabel, it.date ? "收录 " + it.date : "", it.checkedAt ? "巡检 " + it.checkedAt : ""]
            .filter(function (v) { return v; }).join("  ·  ");
        var body = [];
        if (it.note) { body.push(it.note); }
        if (it.excerpt) { body.push("补充原文\n" + it.excerpt); }
        if (it.deadlines && it.deadlines.length) {
            body.push("原文时限\n" + it.deadlines.map(function (item) {
                return "· " + item.kind + " " + item.date + "（" + item.evidence + "）";
            }).join("\n"));
        }
        if (it.deadlineReview || (!it.deadlineVersion && it.expires)) {
            body.push("时限待核，请按原文确认各环节的截止时间。");
        }
        if (it.channels && it.channels.length) {
            var lines = it.channels.map(function (ch) {
                if (!ch) { return ""; }
                var mode = ch.mode === "manual" ? "人工" : "可采";
                return "· " + (ch.name || "") + "（" + mode + "）" + (ch.url || "暂无公开链接");
            }).filter(function (v) { return v; });
            if (lines.length) { body.push("渠道\n" + lines.join("\n")); }
        }
        if (it.url) { body.push("原文链接：" + it.url); }
        $("dText").textContent = body.join("\n\n");
        var dOpen = $("dOpen");
        dOpen.textContent = style.cap;
        dOpen.hidden = !it.url;
        $("dActions").hidden = false;
        $("dShot").hidden = true;
        updatePickButton();
    }

    function canPick(it) {
        if (!it) { return false; }
        if (it.kind === "topic") { return true; }
        return ["官方更新", "官方资料", "补证待核", "待核线索", "手动补录", "入口待核"].indexOf(it.state) >= 0 || !!it.isLead;
    }

    function isPicked(it) {
        if (!it) { return false; }
        var hit = false;
        srcTopics.forEach(function (t) {
            if (it.key && t.key === it.key) { hit = true; }
            else if (it.url && t.url === it.url) { hit = true; }
        });
        return hit;
    }

    function entryOf(it) {
        return {
            kind: it.kind, key: it.key || "", title: it.title || "", publisher: it.publisher || "",
            state: it.state || "", published: it.published || "", date: it.date || "",
            url: it.url || "", note: it.note || "", excerpt: it.excerpt || "",
            expires: it.expires || "", deadlineVersion: it.deadlineVersion, deadlines: it.deadlines,
            deadlineReview: it.deadlineReview, isLead: !!it.isLead, column: it.column || ""
        };
    }

    function updatePickButton() {
        var it = srcSelected;
        var pick = $("dPick");
        var ok = canPick(it);
        pick.hidden = !ok;
        if (ok) { pick.textContent = isPicked(it) ? "移出选题" : "留作选题"; }
        var ev = $("dEvidence");
        ev.hidden = !(ok && it && it.state !== "官方更新" && it.state !== "官方资料");
        var toDraft = $("dToDraft");
        if (toDraft) { toDraft.hidden = !(it && it.kind !== "site"); }
        $("dSite").hidden = !(it && it.site);
    }

    function togglePick() {
        var it = srcSelected;
        if (!it) { toast("先选一条消息", true); return; }
        var keep = !isPicked(it);
        hostCall("sourcePick", { keep: keep, entry: entryOf(it) }).then(function () {
            var copy = normItem(entryOf(it), "topic");
            if (keep) {
                srcTopics = [copy].concat(srcTopics.filter(function (t) {
                    return !(t.key === copy.key || (copy.url && t.url === copy.url));
                }));
            } else {
                srcTopics = srcTopics.filter(function (t) {
                    return !(t.key === it.key || (it.url && t.url === it.url));
                });
            }
            updatePickButton();
            renderFeed();
            toast(keep ? "已留作选题" : "已移出选题");
        }).catch(function (e) { toast("操作失败：" + e.message, true); });
    }

    function openEvidenceDialog() {
        var it = srcSelected;
        if (!it) { toast("先选一条消息", true); return; }
        var body = document.createElement("div");
        body.className = "src-form";
        var fields = [
            { id: "evUrl", label: "原文链接", type: "text", value: it.url || "" },
            { id: "evPublished", label: "发布日期", type: "date", value: it.published || "" },
            { id: "evExcerpt", label: "补充原文", type: "textarea", value: it.excerpt || "" }
        ];
        var inputs = {};
        fields.forEach(function (f) {
            var row = document.createElement("div");
            row.className = "src-form-row";
            var lab = document.createElement("label");
            lab.textContent = f.label;
            lab.setAttribute("for", f.id);
            var input;
            if (f.type === "textarea") { input = document.createElement("textarea"); } else { input = document.createElement("input"); input.type = f.type; }
            input.id = f.id;
            input.className = "src-form-input";
            input.value = f.value;
            inputs[f.id] = input;
            row.appendChild(lab);
            row.appendChild(input);
            body.appendChild(row);
        });
        openModal({
            title: "补充原文 · " + (it.title || ""),
            body: body,
            buttons: [
                { label: "取消", kind: "ghost", action: function (close) { close(); } },
                {
                    label: "保存", kind: "primary", action: function (close) {
                        var url = inputs.evUrl.value.trim();
                        var excerpt = inputs.evExcerpt.value.trim();
                        if (!url && !excerpt) { toast("链接和原文至少填一样", true); return; }
                        var entry = entryOf(it);
                        entry.url = url || entry.url;
                        entry.published = inputs.evPublished.value || entry.published;
                        entry.excerpt = excerpt;
                        entry.state = "补证待核";
                        entry.isLead = true;
                        if (!entry.key) { entry.key = "evidence|" + (entry.url || entry.title); }
                        hostCall("sourceEvidence", { entry: entry }).then(function () {
                            close();
                            toast("已补充原文，写进补录");
                            it.state = "补证待核";
                            it.isLead = true;
                            it.url = entry.url;
                            it.excerpt = excerpt;
                            loadSourceData();
                        }).catch(function (e) { toast("补充失败：" + e.message, true); });
                    }
                }
            ]
        });
    }

    function fetchSite(site, card) {
        srcSelected = null;
        srcSite = site;
        resetSelection();
        if (card) { card.className = "src-card is-on"; }
        $("dStatus").textContent = "正在打开…";
        $("dStatus").style.color = "#19664F";
        $("dTitle").textContent = site.name;
        $("dDates").textContent = site.url || "";
        $("dActions").hidden = false;
        $("dOpen").textContent = "打开官网";
        $("dOpen").hidden = false;
        $("dShot").hidden = false;
        $("dText").textContent = "";
        $("dPick").hidden = true;
        $("dEvidence").hidden = true;
        hostCall("sourceFetch", { site: site.name, timeout: 30000 }, 45000).then(function (page) {
            srcSitePage = page;
            $("dStatus").textContent = page.status ? "登录态 · " + page.status : "已取页";
            $("dTitle").textContent = page.title || site.name;
            $("dDates").textContent = page.url || "";
            $("dText").textContent = page.text || "（没有取到正文）";
        }).catch(function (e) {
            $("dStatus").textContent = "失败";
            $("dText").textContent = e.message;
        });
    }

    // 复制统一走宿主（08-publish.js 的 copyPlain，落系统剪贴板并回一条消息）。
    // 这里原来还有一份 document.execCommand 的本地实现，同一个名字、后被 08 覆盖，
    // 等于一直没生效；已删——两份同名函数谁生效取决于文件顺序，这种静默覆盖必须清零。
    function detailUrl() {
        if (srcSitePage) { return srcSitePage.url || ""; }
        if (srcSite) { return srcSite.url || ""; }
        return srcSelected ? srcSelected.url || "" : "";
    }

    function openDetailUrl() {
        var url = detailUrl();
        if (!url) { toast("这条没有原文链接", true); return; }
        hostCall("openExternal", { url: url });
    }

    function copyDetailLink() {
        var url = detailUrl();
        if (!url) { toast("这条没有原文链接", true); return; }
        copyPlain(url, "链接");
    }

    function copyDetailText() {
        var text = $("dText").textContent || "";
        if (!text) { toast("还没有内容", true); return; }
        copyPlain(text, "正文");
    }

    function shotDetail() {
        var name = srcSite ? srcSite.name : "";
        if (!name) { toast("截图只对站点取页有效，先到「站点」取一次", true); return; }
        hostCall("sourceShot", { site: name, timeout: 30000 }, 45000).then(function (res) {
            toast("截图已存：" + res.path);
        }).catch(function (e) { toast("截图失败：" + e.message, true); });
    }


    function openExtraDialog() {
        var body = document.createElement("div");
        body.className = "src-form";
        var fields = [
            { id: "extraFrom", label: "发布方", type: "select" },
            { id: "extraTitle", label: "标题", type: "text" },
            { id: "extraDate", label: "发布日期", type: "date" },
            { id: "extraUrl", label: "原文链接", type: "text" },
            { id: "extraBody", label: "正文或摘要", type: "textarea" }
        ];
        var inputs = {};
        fields.forEach(function (f) {
            var row = document.createElement("div");
            row.className = "src-form-row";
            var lab = document.createElement("label");
            lab.textContent = f.label;
            lab.setAttribute("for", f.id);
            var input;
            if (f.type === "select") {
                input = document.createElement("select");
                srcSources.forEach(function (s) {
                    var op = document.createElement("option");
                    op.value = s.name; op.textContent = s.name;
                    input.appendChild(op);
                });
            } else if (f.type === "textarea") {
                input = document.createElement("textarea");
            } else {
                input = document.createElement("input");
                input.type = f.type;
            }
            input.id = f.id;
            input.className = "src-form-input";
            if (f.id === "extraDate") { input.value = today(); }
            inputs[f.id] = input;
            row.appendChild(lab);
            row.appendChild(input);
            body.appendChild(row);
        });
        openModal({
            title: "补录消息",
            body: body,
            buttons: [
                { label: "取消", kind: "ghost", action: function (close) { close(); } },
                {
                    label: "保存", kind: "primary", action: function (close) {
                        var title = inputs.extraTitle.value.trim();
                        if (!title) { toast("标题不能空", true); return; }
                        var entry = {
                            publisher: inputs.extraFrom.value,
                            title: title,
                            published: inputs.extraDate.value,
                            url: inputs.extraUrl.value.trim(),
                            note: inputs.extraBody.value.trim(),
                            state: "手动补录",
                            isLead: true,
                            date: today()
                        };
                        hostCall("sourceAddExtra", { entry: entry }).then(function () {
                            close();
                            toast("已补录");
                            loadSourceData();
                        }).catch(function (e) { toast("补录失败：" + e.message, true); });
                    }
                }
            ]
        });
    }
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

    // ---------- 信源页：列表、选题、管理、站点卡片与站点面板 ----------
    // 这一段只负责"把 srcItems / srcTopics / srcSites 画成页面"，不碰加载与落盘。
    // 台账有自己的文件（06-source-ledger.js），线索流的卡片骨架与详情在 06-source-core.js。

    function renderSource() {
        var q = keyword();
        // 汇总页最上面先放台账概览：大多数时候采集没有新东西，这一块才是每天要看的地方
        if (!q) { renderLedgerOverview(); }
        var pub = $("srcPublisher").value;
        var recs = srcItems.filter(function (it) {
            return (!pub || it.publisher === pub) && hitKeyword(it, q) && quickHit(it);
        });
        var insp = srcInspect.filter(function (it) {
            return !q || ((it.publisher || "") + " " + (it.column || "") + " " + (it.summary || "") + " " + (it.listUrl || "")).indexOf(q) >= 0;
        });
        var verified = recs.filter(function (it) { return it.state === "官方更新"; });
        var expired = verified.filter(isExpired);
        var active = verified.filter(function (it) { return expired.indexOf(it) < 0; });
        var leads = recs.filter(function (it) { return (it.isLead && it.state !== "官方更新") || /补证待核|手动补录/.test(it.state); });
        var refs = recs.filter(function (it) { return it.state === "官方资料"; });
        var failures = insp.filter(function (it) { return /读取失败|正文读取失败/.test(it.state || ""); });

        var mWrite = $("mWrite");
        mWrite.textContent = "可写 " + active.length + (expired.length ? "，过期 " + expired.length : "");
        mWrite.style.color = expired.length ? "#A03A2F" : "#54645F";
        $("mPending").textContent = "待核 " + leads.length;
        $("mMaterial").textContent = "资料 " + refs.length;
        var mPatrol = $("mPatrol");
        if (failures.length) {
            mPatrol.textContent = "巡检异常 " + failures.length;
            mPatrol.style.color = "#A03A2F";
        } else {
            mPatrol.textContent = "巡检 " + insp.length + " 栏目";
            mPatrol.style.color = "#54645F";
        }

        var rangeText = srcDays === 1 ? "今天" : "近 " + srcDays + " 天";
        // 未归类不是"没栏"，是规则没覆盖到：把它说出来，否则人以为自己看全了
        var loose = recs.filter(function (it) { return !it.columnKey; }).length;
        addLabel(rangeText + " · 按发文日期降序（" + recs.length + " 条，可写 " + active.length + "）" +
            (loose ? "，其中 " + loose + " 条未归类" : ""));
        if (!recs.length) {
            addLabel(q ? "没有匹配「" + q + "」的条目。" : "这个范围内没有记录。");
            return;
        }
        var hasToday = recs.some(function (it) { return displayDay(it).key === todayKey; });
        if (loose) {
            addLabel("有 " + loose + " 条没命中任何栏目规则。到「栏目管理」补关键词 / 站点 / 域名，或者确认它们本来就不重要。", true);
        }
        if (!hasToday) {
            addLabel("今日无新增。以下是" + rangeText + "仍在有效期内的 " + active.length + " 条，其余为线索与历史资料。");
        }

        var buckets = {};
        recs.forEach(function (it) {
            var day = displayDay(it);
            if (!buckets[day.key]) { buckets[day.key] = []; }
            buckets[day.key].push(it);
        });
        var cut = new Date(); cut.setDate(cut.getDate() - 30);
        var cutKey = cut.getFullYear() + "-" + pad2(cut.getMonth() + 1) + "-" + pad2(cut.getDate());
        var curYear = todayKey.slice(0, 4);
        var older = [];

        Object.keys(buckets).sort().reverse().forEach(function (dayKey) {
            var items = buckets[dayKey];
            var rows = items.map(function (it) {
                var exp = isExpired(it);
                return { it: it, state: exp ? "已过期" : it.state, rank: exp ? 4 : (it.state === "官方更新" ? 0 : (/补证待核|手动补录/.test(it.state) || it.isLead ? 1 : 3)), expires: confirmedExpiry(it) };
            });
            rows.sort(function (a, b) {
                if (a.rank !== b.rank) { return a.rank - b.rank; }
                return (a.expires || "9999").localeCompare(b.expires || "9999");
            });
            var noWrite = !rows.some(function (r) { return r.state === "官方更新"; });
            if (/^\d{4}-\d{2}-\d{2}$/.test(dayKey) && dayKey < cutKey && noWrite) {
                older = older.concat(rows);
                return;
            }
            var dayLabel = /^\d{4}-\d{2}-\d{2}$/.test(dayKey) ? (dayKey.slice(0, 4) !== curYear ? dayKey : dayKey.slice(5)) : dayKey;
            var writeCount = rows.filter(function (r) { return r.state === "官方更新"; }).length;
            addLabel(dayLabel + " · " + rows.length + " 条 · 可写 " + writeCount + (dayKey === todayKey ? " · 今天" : ""), true);
            var inferred = items.filter(function (it) { return displayDay(it).inferred; }).length;
            if (inferred) { addLabel(inferred + " 条没有可靠发文日期，按收录日期归入。"); }
            rows.forEach(function (r) {
                if (r.state === "已过期") {
                    var copy = {};
                    Object.keys(r.it).forEach(function (k) { copy[k] = r.it[k]; });
                    copy.state = "已过期";
                    makeCard(copy, true);
                } else if (r.state === "官方更新") {
                    makeCard(r.it, false);
                } else {
                    makeCard(r.it, true);
                }
            });
        });

        if (older.length) {
            addLabel("更早的资料（" + older.length + " 条，发文日期超过 30 天）", true);
            older.forEach(function (r) { makeCard(r.it, true); });
        }

        if (insp.length) {
            var tail = insp.length + " 个栏目" + (failures.length ? "，" + failures.length + " 个异常" : "");
            var btn = document.createElement("button");
            btn.type = "button";
            btn.className = "src-btn src-toggle";
            btn.textContent = (srcShowChecks ? "收起栏目巡检" : "展开栏目巡检") + "（" + tail + "）";
            btn.addEventListener("click", function () { srcShowChecks = !srcShowChecks; renderFeed(); });
            $("srcFeed").appendChild(btn);
            if (srcShowChecks) {
                insp.forEach(function (item) {
                    makeCard(normItem(item, "inspect"), false);
                });
            }
        }
    }

    function pad2(n) { return (n < 10 ? "0" : "") + n; }

    function renderTopics() {
        clearMetrics();
        var q = keyword();
        var list = srcTopics.filter(function (it) { return hitKeyword(it, q); });
        if (!list.length) { addLabel("还没有留作选题的消息。"); return; }
        list.forEach(function (it) { makeCard(it, false); });
    }

    function renderManage() {
        clearMetrics();
        var q = keyword();
        var list = srcSources.filter(function (s) {
            if (!q) { return true; }
            var hay = [s.name, s.type, s.note].concat((s.channels || []).map(function (ch) { return (ch.name || "") + " " + (ch.kind || "") + " " + (ch.note || ""); })).join(" ");
            return hay.indexOf(q) >= 0;
        });
        var total = 0, auto = 0;
        list.forEach(function (s) {
            (s.channels || []).forEach(function (ch) {
                if (!ch) { return; }
                total++;
                if (ch.mode === "auto") { auto++; }
            });
        });
        addLabel(list.length + " 个信源 · " + total + " 个渠道 · 可自动巡查 " + auto + " 个");
        var groups = {};
        list.forEach(function (s) { (groups[s.type || "未分组"] = groups[s.type || "未分组"] || []).push(s); });
        Object.keys(groups).sort().forEach(function (type) {
            addLabel(type + "（" + groups[type].length + "）", true);
            groups[type].forEach(function (s) {
                var entry = {
                    kind: "source", key: "source|" + s.name, title: s.name, publisher: type,
                    state: s.url ? "官方入口" : "入口待核", url: s.url || "", note: s.note || "",
                    published: "", date: "", expires: "", isLead: false
                };
                makeCard(entry, true);
            });
        });
    }

    function siteCardState(site, stState) {
        if (stState === "已登录") { return "官方入口"; }
        if (stState === "需登录" || stState === "未登录") { return "待核线索"; }
        if (stState === "读取失败") { return "补证待核"; }
        return site.needsLogin ? "待核线索" : "官方入口";
    }

    function renderSites() {
        clearMetrics();
        var q = keyword();
        addLabel("站点入口（" + srcSites.length + " 个，各自独立登录态）", true);
        var needCount = 0;
        srcSites.forEach(function (site) {
            if (q && (site.name || "").indexOf(q) < 0) { return; }
            var st = srcStatus[site.profile] || null;
            var stState = st ? (st.state || "") : "";
            var cardState = siteCardState(site, stState);
            if (cardState === "待核线索") { needCount++; }
            var title = stState === "需登录" ? site.name + "（需登录）" : site.name;
            var entry = {
                kind: "site", key: "site|" + site.profile + "|" + site.url, title: title,
                publisher: site.group || "", state: cardState, stateLabel: stState || "未体检",
                url: site.url || "",
                published: st ? (st.checkedAt || "") : "", date: "", expires: "", isLead: false,
                note: (site.note || "") + (st ? ("\n" + "体检 " + stState + " · " + (st.checkedAt || "") + "\n证据：" + (st.evidence || "")) : "\n未体检（点「体检登录态」）"),
                site: site
            };
            makeCard(entry, true);
        });
        if (needCount) {
            $("mPending").textContent = "需登录 " + needCount;
            $("mPending").style.color = "#8A5A12";
            $("mPending").style.display = "";
        }
    }


    var siteOpen = false;
    var siteExpanded = false;

    function sendSiteRect() {
        if (!siteOpen) { return; }
        var body = $("srcSiteBody");
        if (!body) { return; }
        var r = body.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) { return; }
        hostCall("sourceSiteRect", {
            x: Math.round(r.left), y: Math.round(r.top),
            w: Math.round(r.width), h: Math.round(r.height)
        }).catch(function () { });
    }

    function openSitePane(site) {
        if (!site) { toast("这条不是站点", true); return; }
        siteOpen = true;
        siteExpanded = false;
        $("sourcePage").className = "source-page has-site";
        $("srcSitePane").hidden = false;
        $("srcSiteName").textContent = site.name || "站点";
        $("srcSiteHint").textContent = "正在打开…";
        $("btnSiteExpand").textContent = "展开";
        setTimeout(function () {
            var r = $("srcSiteBody").getBoundingClientRect();
            hostCall("sourceSiteOpen", {
                site: site.name, url: site.url || "",
                x: Math.round(r.left), y: Math.round(r.top),
                w: Math.round(r.width), h: Math.round(r.height),
                timeout: 35000
            }, 45000).then(function (page) {
                $("srcSiteHint").textContent = (page.status ? "登录态 · " + page.status : "已打开") + (page.title ? "  ·  " + page.title : "");
            }).catch(function (e) {
                $("srcSiteHint").textContent = "打开失败：" + e.message;
            });
        }, 80);
    }

    function closeSitePane() {
        if (!siteOpen) { return; }
        siteOpen = false;
        siteExpanded = false;
        $("sourcePage").className = "source-page";
        $("srcSitePane").hidden = true;
        $("srcSiteName").textContent = "站点";
        $("srcSiteHint").textContent = "";
        $("btnSiteExpand").textContent = "展开";
        hostCall("sourceSiteClose").catch(function () { });
    }

    function reloadSitePane() {
        if (!siteOpen) { toast("先打开一个站点", true); return; }
        $("srcSiteHint").textContent = "正在重新加载…";
        hostCall("sourceSiteReload").then(function () {
            $("srcSiteHint").textContent = "已重新加载";
        }).catch(function (e) { $("srcSiteHint").textContent = "重载失败：" + e.message; });
    }

    function detectSitePane() {
        if (!siteOpen || !srcSelected || !srcSelected.site) { toast("先选一个站点", true); return; }
        $("srcSiteHint").textContent = "正在读取当前页面…";
        hostCall("sourceSiteDetect", { site: srcSelected.site.name, timeout: 30000 }, 45000).then(function (res) {
            $("srcSiteHint").textContent = "登录态 · " + (res.status || "未知") + (res.detail ? "  ·  " + res.detail : "");
        }).catch(function (e) { $("srcSiteHint").textContent = "检测失败：" + e.message; });
    }

    function toggleSiteExpand() {
        if (!siteOpen) { return; }
        siteExpanded = !siteExpanded;
        $("sourcePage").className = "source-page has-site" + (siteExpanded ? " site-wide" : "");
        $("btnSiteExpand").textContent = siteExpanded ? "还原" : "展开";
        setTimeout(sendSiteRect, 80);
    }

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
    // ---------- 全局事件绑定 ----------
    // 之前这些 addEventListener 混在信源那一片里，改一个面板要翻到 1,182 行的尾巴上找绑定，
    // 找得到函数也找不到"谁在调它"。现在统一放这里：按界面区域自上而下排，只做"把事件接到函数"。
    // 新加控件：id 写进 00-head.js 的 els，绑定写到这里对应的区域，业务逻辑留在各自分片。

    els.title.addEventListener("input", markDirty);
    $("btnMaint").addEventListener("click", openMaintenance);
    if (els.originBar) {
        els.originBar.addEventListener("click", function (event) {
            var a = event.target.closest ? event.target.closest("[data-url]") : null;
            if (!a) { return; }
            event.preventDefault();
            hostCall("openExternal", { url: a.getAttribute("data-url") })
                .catch(function (e) { toast(e.message, true); });
        });
    }
    els.summary.addEventListener("input", function () { fitSummary(); markDirty(); });
    els.audience.addEventListener("input", function () { fitAudience(); markDirty(); });
    gradeButtons().forEach(function (b) {
        b.addEventListener("click", function () {
            if (b.disabled) { return; }
            var grade = String(b.getAttribute("data-grade") || "");
            var next = b.classList.contains("is-on") ? "" : grade;   // 再点一下就是取消定级
            if (S.draft) { S.draft.grade = next; }
            paintGrade(next);
            markDirty();
        });
    });
    els.cardText.addEventListener("input", markDirty);
    els.btnCardLink.addEventListener("click", function () { applyCardSource(); });
    els.btnCardLinkClear.addEventListener("click", function () { clearCardSource(); });
    els.cardLinkInput.addEventListener("keydown", function (event) {
        if (event.key === "Enter") { event.preventDefault(); applyCardSource(); }
    });
    els.cardLinkTitle.addEventListener("keydown", function (event) {
        if (event.key === "Enter") { event.preventDefault(); applyCardSource(); }
    });
    els.btnCoverPick.addEventListener("click", function () { pickImage("cover"); });
    els.coverSlot.addEventListener("click", function () { pickImage("cover"); });
    els.btnCoverClear.addEventListener("click", function (event) { event.stopPropagation(); clearCover(); });
    els.btnCardImageAdd.addEventListener("click", function () { pickImage("gallery"); });
    els.pagerPrev.addEventListener("click", function () { pageCardImages(-1); });
    els.pagerNext.addEventListener("click", function () { pageCardImages(1); });
    els.btnCardImageDel.addEventListener("click", function () { removeCardImage(S.cardPage); });
    $("btnNotesClose").addEventListener("click", closeNotesPane);
    $("btnNotesCancel").addEventListener("click", cancelNotesEdit);
    $("btnNotesEdit").addEventListener("click", enterNotesEdit);
    $("btnNotesApply").addEventListener("click", applyNotes);
    $("btnNotesBack").addEventListener("click", closeNotesSite);
    $("btnNotesSiteExpand").addEventListener("click", toggleNotesSiteExpand);
    $("btnNotesSiteReload").addEventListener("click", function () {
        if (!notesSiteOpen) { return; }
        $("notesSiteTitle").textContent = "正在重新加载…";
        hostCall("sourceSiteReload").then(function () {
            $("notesSiteTitle").textContent = "已重新加载";
        }).catch(function (e) { $("notesSiteTitle").textContent = "重载失败：" + e.message; });
    });
    $("btnFavOpen").addEventListener("click", toggleFavorites);
    $("btnImgFolder").addEventListener("click", function () {
        hostCall("imageFolder", { role: "root" }).catch(function (e) { toast(e.message, true); });
    });
    $("btnFavClose").addEventListener("click", closeFavorites);
    $("notesField").addEventListener("input", scheduleNotesLinks);

    els.btnSave.addEventListener("click", function () { saveDraft(); });
    els.btnCopyText.addEventListener("click", function () { copyText(); });
    els.btnCopyRich.addEventListener("click", function () { copyRich(); });
    els.btnPreview.addEventListener("click", function () { previewArticle(); });
    els.btnLibrary.addEventListener("click", function () {
        if (els.library.hidden) { openLibrary(); } else { closeLibrary(); }
    });
    $("tabWork").addEventListener("click", function () { setMode("work"); });
    $("tabSource").addEventListener("click", function () { setMode("source"); });
    $("tabHj").addEventListener("click", function () { setMode("collections"); });
    $("deviceSwitch").addEventListener("click", function (event) {
        var btn = event.target.closest ? event.target.closest("button[data-device]") : null;
        if (!btn) { return; }
        setDevice(btn.dataset.device);
    });
    $("tabWx").addEventListener("click", function () { openWxPane(); });
    $("btnWxClose").addEventListener("click", closeWxPane);
    $("btnWxReload").addEventListener("click", reloadWxPane);
    $("btnWxAddTab").addEventListener("click", function () { addWxTab(""); });
    $("btnWxGo").addEventListener("click", goWxUrl);
    $("wxUrl").addEventListener("keydown", function (event) {
        if (event.key === "Enter") { event.preventDefault(); goWxUrl(); }
    });
    window.addEventListener("resize", function () { sendWxRect(); });
    $("btnSrcRefresh").addEventListener("click", function () {
        // 台账视图的「刷新」就是重读台账文件，不重跑采集
        if (srcView === "ledger") { loadLedger(true).then(function () { renderFeed(); }); return; }
        loadLedger();
        loadSourceData();
    });
    $("srcRange").addEventListener("change", loadSourceData);
    $("srcQuick").addEventListener("change", renderFeed);
    $("srcPublisher").addEventListener("change", renderFeed);
    $("srcSearch").addEventListener("input", renderFeed);
    $("btnSrcExtra").addEventListener("click", openExtraDialog);
    $("btnSrcCheck").addEventListener("click", function () {
        hostCall("sourceCheckLogin").then(function (res) { toast(res.tip || "体检已启动"); })
            .catch(function (e) { toast("体检启动失败：" + e.message, true); });
    });
    // 侧栏是动态的（栏目来自配置），所以用委托：只在容器上挂一次，按钮重建也不用重新绑
    $("sourcePage").querySelector(".src-nav").addEventListener("click", function (event) {
        var btn = event.target.closest ? event.target.closest(".src-nav-btn") : null;
        if (!btn) { return; }
        Array.prototype.forEach.call(document.querySelectorAll("#sourcePage .src-nav-btn"), function (b) {
            b.className = "src-nav-btn" + (b.classList.contains("src-nav-sub") ? " src-nav-sub" : "");
            if (b.dataset.column && columnDef(b.dataset.column) && columnDef(b.dataset.column).orphan) { b.className += " is-off"; }
        });
        btn.className = "src-nav-btn is-on" + (btn.classList.contains("src-nav-sub") ? " src-nav-sub" : "") +
            (btn.dataset.column && columnDef(btn.dataset.column) && columnDef(btn.dataset.column).orphan ? " is-off" : "");
        srcView = btn.dataset.view;
        if (btn.dataset.column) { srcColumn = btn.dataset.column; }
        if (srcView === "columns") { loadColumns(true).then(function () { renderFeed(); }); return; }
        renderFeed();
    });
    $("dOpen").addEventListener("click", openDetailUrl);
    $("dPick").addEventListener("click", togglePick);
    $("dToDraft").addEventListener("click", toDraftFromSelected);
    $("dEvidence").addEventListener("click", openEvidenceDialog);
    $("dSite").addEventListener("click", function () {
        if (srcSelected && srcSelected.site) { openSitePane(srcSelected.site); }
        else { toast("这条不是站点", true); }
    });
    $("btnSiteReload").addEventListener("click", reloadSitePane);
    $("btnSiteDetect").addEventListener("click", detectSitePane);
    $("btnSiteExpand").addEventListener("click", toggleSiteExpand);
    $("btnSiteClose").addEventListener("click", closeSitePane);
    window.addEventListener("resize", sendSiteRect);
    $("dCopyLink").addEventListener("click", copyDetailLink);
    $("dCopyText").addEventListener("click", copyDetailText);
    $("dShot").addEventListener("click", shotDetail);






    $("btnLibClose").addEventListener("click", closeLibrary);
    $("btnLibCapture").addEventListener("click", captureAsset);
    els.btnLibMerge.addEventListener("click", mergeAssets);
    $("btnAddDate").addEventListener("click", addDate);
    $("btnAddArticle").addEventListener("click", function () { addDraft("article"); });
    $("btnAddCard").addEventListener("click", function () { addDraft("card"); });
    els.stashEntry.addEventListener("click", function () { openStash(); });
    els.stashEntry.addEventListener("contextmenu", function (event) {
        event.preventDefault();
        if (!S.stash || !S.stash.count) { toast("存稿箱是空的"); return; }
        showMenu(event, [{
            label: "打开存稿箱（" + S.stash.count + " 篇）",
            action: function () { openStash(); }
        }, {
            label: "把当前这一篇退回存稿箱",
            action: function () {
                if (S.stashMode) { toast("已经在存稿箱里了"); return; }
                if (!S.draft) { toast("先选一篇稿件", true); return; }
                draftToStash(S.draftIndex);
            }
        }]);
    });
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
    // ---------- 启动 ----------
    // 这里是整个界面的最后一段，也是唯一该出现 `}());` 的地方。
    //
    // 顺序是有意的：先把所有分片读进来（函数声明提升，谁先谁后都不影响调用），
    // 再把全局事件绑完（09-wire.js），最后才 boot() —— boot 会去拉快照、渲染，
    // 渲染过程里如果误触发了某个事件，此时监听器已经就位，不会漏。
    //
    // 拆片的代价就落在这一行上：以前收尾藏在 09-boot.js 末尾，新加分片排在它后面，
    // 闭包就提前关了，后面的代码跑到闭包外面去，报 "xxx is not defined"，而且只在
    // 控制台里，界面照常打开，看不出坏在哪。build2.ps1 现在会校验收尾只出现一次且在末尾。
    hjBind();
    boot();
}());
