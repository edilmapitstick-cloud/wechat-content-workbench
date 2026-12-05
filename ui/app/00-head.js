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

