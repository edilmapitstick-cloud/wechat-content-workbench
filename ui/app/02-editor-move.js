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

