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

