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
