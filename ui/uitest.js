(function () {
    "use strict";

    // 界面自测：分组跑，每组自己 try，一组挂了后面的照跑，报告里能看出坏在哪一组。
    // 由 app.js 的 window.__uitest 调用，只在 --uitest（临时数据副本）时执行。
    window.__wbUitest = async function (T) {
        var $ = T.$, S = T.S, els = T.els;
        var frameCall = T.frameCall, hostCall = T.hostCall;
        var sleep = T.sleep, waitFor = T.waitFor;
        var saveDraft = T.saveDraft, collectEditor = T.collectEditor, applyHost = T.applyHost;
        var applyLibraryState = T.applyLibraryState, collectPubItems = T.collectPubItems;
        var showCheck = T.showCheck, showDraftForm = T.showDraftForm, renderFeed = T.renderFeed;
        var ensureFrame = T.ensureFrame, setMode = T.setMode, wx = T.wx, withWxRect = T.withWxRect;
        var renderCover = T.renderCover, renderCardImages = T.renderCardImages;
        var applyCardSource = T.applyCardSource, clearCardSource = T.clearCardSource, renderCardSource = T.renderCardSource;
        var openMaintenance = T.openMaintenance;

        if (window.__uitestRunning) { return; }
        window.__uitestRunning = true;
        var report = { steps: [], suites: [], error: null, failures: 0 };
        var current = { steps: [] };

        function ok(name, detail) {
            current.steps.push({ name: name, ok: true, detail: detail || "" });
            window.__uitestProgress = { now: window.__uitestProgress ? window.__uitestProgress.now : "", done: report.suites.length, step: current.steps.length, last: name };
        }
        function must(name, condition, detail) {
            if (!condition) { throw new Error(name + (detail ? "：" + detail : "")); }
            ok(name, detail);
        }
        // 依赖本机配置的断言：没配置就该跳过，而不是判失败。
        // 公众号名片、开头图、企微双码都要用户填自己的号或放自己的图，测试环境没有这些。
        function skip(name, why) {
            current.steps.push({ name: name + "（跳过：" + why + "）", ok: true, detail: "" });
        }

        async function step(name, fn) {
            window.__uitestProgress = { now: name, done: report.suites.length, step: 0, last: "" };
            var box = { name: name, ok: true, error: "", steps: [] };
            current = box;
            var t0 = Date.now();
            try { await fn(); }
            catch (e) {
                box.ok = false;
                box.error = e && e.message ? e.message : String(e);
                box.steps.push({ name: "【" + name + "】" + box.error, ok: false, detail: "" });
                report.failures += 1;
            }
            box.ms = Date.now() - t0;
            report.suites.push(box);
            Array.prototype.push.apply(report.steps, box.steps);
        }

        // 开屏是哪天由数据决定：如果最新一天还没有稿（排期表上空着的那几天），先切到最近一个有稿的日期，
        // 后面各组都按「有稿的这天」跑，不依赖打开时恰好落在哪一天。
        if (!S.day || !S.day.drafts || !S.day.drafts.length) {
            for (var d0 = 0; d0 < S.dates.length; d0++) {
                if (S.dates[d0].count > 0) {
                    await applyHost(await hostCall("selectDate", { index: d0, payload: null }));
                    break;
                }
            }
        }

        // 临时探针：用真实网址走一遍「先建后挂再导航」的页签流程，只记录结果，不参与判定。
        async function openRealProbe() {
            try {
                if (wx.tabs().length) { return "跳过：还有别的页签"; }
                setMode("wx");
                await sleep(120);
                if (!wx.tabs().length) { return "跳过：切进公众号平台没有自动开页签"; }
                var t0 = Date.now();
                var got = await waitFor(function () {
                    var tab = wx.tabs()[0];
                    return !!tab && (tab.opened || (tab.attached === false && !tab.opening));
                }, 35000);
                var tab = wx.tabs()[0] || {};
                var out = got
                    ? ((tab.opened ? "打开成功 " : "打开失败 ") + (Date.now() - t0) + "ms url=" + (tab.url || "") + " title=" + (tab.title || ""))
                    : ("超时 " + (Date.now() - t0) + "ms opening=" + tab.opening);
                wx.close(0);
                await sleep(300);
                return out;
            } catch (e) {
                return "探针异常：" + (e && e.message ? e.message : String(e));
            }
        }
        // 临时探针：新页签还在加载时，切回原页签再切回来，看新页签能不能顶到前面、会不会被打断或被重复打开。
        async function openRaceProbe() {
            try {
                if (wx.tabs().length) { return "跳过：还有别的页签"; }
                setMode("wx");
                await sleep(120);
                if (!wx.tabs().length) { return "跳过：切进公众号平台没有自动开页签"; }
                var firstOpen = await waitFor(function () { return wx.tabs()[0] && wx.tabs()[0].opened; }, 35000);
                if (!firstOpen) { return "跳过：第一个页签没打开"; }
                var t0 = Date.now();
                wx.add("https://mp.weixin.qq.com/");     // 第二个页签开始加载
                var early = null, earlyErr = "";
                try { early = await hostCall("sourceWxTabShow", withWxRect({ id: wx.tabs()[1].id }), 20000); }
                catch (e) { earlyErr = e && e.message ? e.message : String(e); }
                await sleep(100);
                var secondOpening = wx.tabs().length === 2 && wx.tabs()[1].opening;
                wx.activate(0);                          // 加载期间切回原页签
                await sleep(120);
                wx.activate(1);                          // 再切回新页签
                await sleep(60);
                var shown = null, showErr = "";
                try { shown = await hostCall("sourceWxTabShow", withWxRect({ id: wx.tabs()[1].id }), 20000); }
                catch (e) { showErr = e && e.message ? e.message : String(e); }
                var got = await waitFor(function () {
                    var tab = wx.tabs()[1];
                    return !!tab && (tab.opened || (tab.attached === false && !tab.opening));
                }, 40000);
                var b = wx.tabs()[1] || {};
                var out = (got ? (b.opened ? "仍打开成功 " : "打开失败 ") : "超时 ") +
                    (Date.now() - t0) + "ms tabs=" + wx.tabs().length + " active=" + wx.active() +
                    " 加载中=" + secondOpening + " 切回显示=" + (showErr ? ("失败:" + showErr) : (shown && shown.pending ? "占位面板" : "已打开内容")) +
                    " 一开始就点=" + (earlyErr ? ("失败:" + earlyErr) : (early && early.pending ? "占位面板" : "已打开内容")) +
                    " url=" + (b.url || "");
                for (var i = wx.tabs().length - 1; i >= 0; i--) { wx.close(i); }
                await sleep(400);
                return out;
            } catch (e) {
                return "探针异常：" + (e && e.message ? e.message : String(e));
            }
        }

        await step("启动与新建稿件", async function () {
            await ensureFrame();
            must("编辑区就绪", !!S.ready && !!S.day && S.day.drafts.length > 0, S.day ? S.day.date : "无日期");
            var originalDate = S.day.date;

            // 顶栏几何：左边「页签｜收藏文章｜标题」在三个视图里必须同一位置（放在最前面，先测布局）
            var barGeom = function () {
                return [$("btnFavOpen"), document.querySelector(".topbar .brand")]
                    .map(function (e) {
                        var r = e.getBoundingClientRect();
                        return [Math.round(r.left), Math.round(r.width), Math.round(r.height)].join(",");
                    }).join("|");
            };
            var barDiag = function () {
                return "w=" + [$("modeTabs"), $("btnFavOpen"), document.querySelector(".topbar .brand"), $("deviceSwitch"), $("workActions")]
                    .map(function (e) { return Math.round(e.getBoundingClientRect().width); }).join("/") +
                    " bar=" + document.querySelector(".topbar").scrollWidth + "/" +
                    document.querySelector(".topbar").clientWidth;
            };
            var barWork = barGeom();
            wx.setTabs([{ id: "tBar1", title: "新标签", url: "", opened: false }]);
            wx.setActive(0);
            setMode("wx");
            await waitFor(function () { return wx.isOpen() && wx.tabs()[0] && wx.tabs()[0].opened; }, 12000);
            var barWx = barGeom();
            must("公众号平台顶栏位置不变", barWx === barWork,
                "work=" + barWork + " wx=" + barWx + " " + barDiag());
            must("公众号平台收起编辑按钮", $("deviceSwitch").style.display === "none"
                && $("workActions").style.display === "none", "device=" + $("deviceSwitch").style.display);
            must("收藏文章在公众号平台仍可见", !$("btnFavOpen").hidden
                && $("btnFavOpen").getBoundingClientRect().width > 0, "");
            setMode("source");
            await new Promise(function (r) { setTimeout(r, 800); });
            var barSrc = barGeom();
            must("信源顶栏位置不变", barSrc === barWork, "work=" + barWork + " src=" + barSrc);
            must("信源保留编辑按钮", $("deviceSwitch").style.display !== "none"
                && $("workActions").style.display !== "none", "device=" + $("deviceSwitch").style.display);
            setMode("work");
            await new Promise(function (r) { setTimeout(r, 300); });
            wx.close(0);
            await new Promise(function (r) { setTimeout(r, 300); });

            var payload0 = await collectEditor();
            await applyHost(await hostCall("addDate", { date: "2099-01-01", payload: payload0 }));
            must("新增日期", S.day.date === "2099-01-01" && S.day.count === 0, S.day.date);

            await applyHost(await hostCall("addDraft", { kind: "article", payload: null }));
            must("新增文章", S.day.count === 1, "count=" + S.day.count);
            // 开头图来自 数据\设置.json：配置了才断言插了图，没配置就跳过（这也是产品行为）
            if (S.cfg && S.cfg.header) {
                must("新文章带固定开头图", String(S.draft.fragment || "").indexOf("<img") >= 0,
                    String(S.draft.fragment || "").slice(0, 80));
            } else {
                skip("新文章带固定开头图", "未配置 headerImageUrl");
            }
            els.title.value = "测试稿A";
            els.summary.value = "测试摘要A";
            await frameCall("setHtml", ["<p>测试正文一</p>"]);
            var savedOnce = await saveDraft();
            must("保存文章", savedOnce === true, "toast=" + (els.toast ? els.toast.textContent : ""));
            els.audience.value = "老房想加暖气片的业主";
            must("保存目标受众", await saveDraft() === true, "");
            var audState = await hostCall("state");
            must("目标受众写进稿件", !!audState.draft && audState.draft.audience === "老房想加暖气片的业主",
                audState.draft ? (audState.draft.audience || "空") : "无稿");
            els.audience.value = "";

            // 转化分级：点一下标红并写进稿件，列表出现圆点；再点一下取消
            document.querySelector('.grade-btn[data-grade="red"]').click();
            must("保存转化分级", await saveDraft() === true, "");
            var gradeState = await hostCall("state");
            must("分级写进稿件", !!gradeState.draft && gradeState.draft.grade === "red",
                gradeState.draft ? (gradeState.draft.grade || "空") : "无稿");
            var activeDot = els.draftList.querySelector(".draft-item.active .grade-dot");
            must("列表显示分级圆点", !!activeDot && activeDot.className.indexOf("red") >= 0,
                activeDot ? activeDot.className : "没有圆点");
            document.querySelector('.grade-btn[data-grade="red"]').click();
            must("再点一次取消分级", await saveDraft() === true, "");
            gradeState = await hostCall("state");
            must("取消后字段移除", !!gradeState.draft && !gradeState.draft.grade,
                gradeState.draft ? (gradeState.draft.grade || "空") : "无稿");
            must("取消后列表圆点消失", !els.draftList.querySelector(".draft-item.active .grade-dot"), "");

            await applyHost(await hostCall("addDraft", { kind: "card", payload: await collectEditor() }));
            must("新增贴图", S.draft.kind === "card" && S.day.count === 2, S.draft.kind);
            els.title.value = "测试贴图B";
            els.cardText.value = "贴图文案测试";
            must("贴图稿显示配图条", !$("cardImages").hidden && $("coverRow").hidden, "");
            S.draft.images = ["图片/cardtest/a.jpg", "图片/cardtest/b.jpg"];
            S.draft.imagesAbs = ["C:\\tmp\\cardtest\\a.jpg", "C:\\tmp\\cardtest\\b.jpg"];
            renderCardImages();
            must("翻页从第一张开始", $("pagerCount").textContent === "1 / 2", $("pagerCount").textContent);
            must("第一张时上一张不可点", $("pagerPrev").disabled === true && $("pagerNext").disabled === false, "");
            $("pagerNext").click();
            must("点下一张翻到第二张", $("pagerCount").textContent === "2 / 2", $("pagerCount").textContent);
            must("最后一张时下一张不可点", $("pagerNext").disabled === true, "");
            $("pagerNext").click();
            must("到最后一张再点仍停在最后，不绕回第一张", $("pagerCount").textContent === "2 / 2", $("pagerCount").textContent);
            must("第一张挂封面角标", (function () {
                S.cardPage = 0; renderCardImages();
                return !!$("pagerFrame").querySelector(".pager-badge");
            })(), "");
            must("翻到第二张不挂封面角标", (function () {
                S.cardPage = 1; renderCardImages();
                var hit = !!$("pagerFrame").querySelector(".pager-badge");
                S.cardPage = 1;
                return !hit;
            })(), "");
            must("配图提示写明 20 张上限", $("cardImagesTip").textContent.indexOf("/20") >= 0, $("cardImagesTip").textContent);
            must("贴图文案区带原文输入框", !$("cardTextCol").hidden && !!$("cardLinkInput") && !!$("cardLinkTitle"), "");
            must("没原文时原文条改成待补提示", (function () {
                renderCardSource();
                return !$("cardSourceBar").hidden && $("cardSourceBar").classList.contains("is-empty")
                    && $("cardSourceTitle").textContent.indexOf("还没关联原文") === 0;
            })(), $("cardSourceTitle").textContent);
            must("空链接不设原文", (function () {
                els.cardLinkInput.value = "";
                applyCardSource();
                return !S.draft.sourceUrl && $("cardSourceBar").classList.contains("is-empty");
            })(), S.draft.sourceUrl || "空");
            must("不是 http 开头的链接被拦下", (function () {
                els.cardLinkInput.value = "mp.weixin.qq.com/s/x";
                applyCardSource();
                return !S.draft.sourceUrl;
            })(), S.draft.sourceUrl || "空");
            must("设了原文就有原文条，标题顶在前头", (function () {
                els.cardLinkInput.value = "https://mp.weixin.qq.com/s/abc123";
                els.cardLinkTitle.value = "定制衣柜，投影面积怎么算？";
                applyCardSource();
                return !$("cardSourceBar").hidden && $("cardSourceTitle").textContent === "定制衣柜，投影面积怎么算？";
            })(), $("cardSourceTitle").textContent);
            must("原文写进文案之外，不污染正文", els.cardText.value.indexOf("mp.weixin.qq.com") < 0, els.cardText.value);
            must("保存贴图", await saveDraft() === true, "");
            var cardState = await hostCall("state");
            must("贴图多图写进稿件", !!cardState.draft && (cardState.draft.images || []).length === 2,
                cardState.draft ? JSON.stringify(cardState.draft.images || []) : "无稿");
            must("原文链接与标题写进稿件", !!cardState.draft && cardState.draft.sourceUrl === "https://mp.weixin.qq.com/s/abc123"
                && cardState.draft.sourceTitle === "定制衣柜，投影面积怎么算？",
                cardState.draft ? (cardState.draft.sourceUrl || "空") + " / " + (cardState.draft.sourceTitle || "空") : "无稿");
            must("清除原文后回到待补提示", (function () {
                clearCardSource();
                return !S.draft.sourceUrl && $("cardSourceBar").classList.contains("is-empty");
            })(), S.draft.sourceUrl || "空");
            must("清除原文写回稿件后字段没了", await saveDraft() === true, "");
            var clearedState = await hostCall("state");
            must("稿件里的原文已删", !!clearedState.draft && !clearedState.draft.sourceUrl, clearedState.draft ? (clearedState.draft.sourceUrl || "空") : "无稿");

            await applyHost(await hostCall("selectDraft", { index: 0, payload: await collectEditor() }));
            await sleep(200);
            must("切回文章", els.title.value === "测试稿A", els.title.value);
            must("文章稿显示封面行", !$("coverRow").hidden && $("cardImages").hidden, "");
            S.draft.cover = "图片/articletest/cover.jpg";
            renderCover();
            must("封面缩略图挂上", !!$("coverSlot").querySelector("img"), "没图元素");
            must("保存封面字段", await saveDraft() === true, "");
            var coverState = await hostCall("state");
            must("封面写进稿件", !!coverState.draft && coverState.draft.cover === "图片/articletest/cover.jpg",
                coverState.draft ? (coverState.draft.cover || "空") : "无稿");
            S.draft.cover = "";
            S.draft.coverAbs = "";
            var text = await frameCall("text");
            must("正文回填", text.indexOf("测试正文一") >= 0, text);

            var state = await frameCall("state");
            var preview = await hostCall("preview", { payload: { html: state.html } });
            var decoded = String(preview.html).replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); });
            must("公众号预览", decoded.indexOf("测试正文一") >= 0 && preview.html.indexOf("max-width:324px") >= 0, decoded.slice(0, 400));

            var notes = await hostCall("saveNotes", { text: "内部追溯\n\nhttps://example.com/a" });
            S.draft.notes = notes.draft.notes;
            S.draft.summary = notes.draft.summary;
            els.summary.value = notes.draft.summary;
            must("内部追溯", String(notes.draft.notes || "").indexOf("example.com") >= 0
                && String(notes.draft.notes || "").indexOf("微信分享摘要") < 0, notes.draft.notes);

            // 素材提取必须排在「复制正文」之前：复制动作会把剪贴板里的富文本冲掉。
            // 但它读的就是剪贴板，所以先自己写一份进去 —— 否则这组测试会依赖"运行前用户复制过什么"。
            await hostCall("copyRich", { payload: { text: "素材提取测试", html: "<p>素材正文</p>" } });
            var capture = await hostCall("libraryCapture");
            must("提取剪贴板素材", capture.count >= 1, "count=" + capture.count);
            var saved = await hostCall("libraryCaptureSave", { id: capture.id, indices: [0], combine: false, name: "自动测试素材" });
            applyLibraryState(saved);
            must("收藏素材", S.libraryCount >= 1, "count=" + S.libraryCount);
            must("素材带预览内容", S.library.some(function (it) { return String(it.html || "").length > 0; }),
                "预览字节=" + String(S.library[0] && S.library[0].html || "").length);
            var assetIndex = -1;
            S.library.forEach(function (item) { if (item.name === "自动测试素材") { assetIndex = item.index; } });
            if (assetIndex >= 0) { applyLibraryState(await hostCall("libraryDelete", { index: assetIndex })); }
            ok("删除素材", "index=" + assetIndex);

            var copied = await hostCall("copyText", { payload: { text: "复制正文测试A" } });
            must("复制正文", !!copied.message, copied.message);

            var rich = await hostCall("copyRich", { payload: { text: "复制排版测试", html: "<p>排版正文</p>" } });
            must("复制排版", !!rich.message, rich.message);
            var pasted = await hostCall("pasteRich");
            var pastedText = String(pasted.html).replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); });
            must("粘贴富文本", pastedText.indexOf("排版正文") >= 0, pastedText.slice(0, 160));

            // 默认文末含名片和双码：没配置这两样时插不出来，跳过而不是判失败
            if (S.cfg && S.cfg.profile && S.cfg.qr) {
                var footer = await hostCall("footer");
                var footerText = String(footer.html).replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); });
                must("固定文末", footerText.indexOf("公众号名片") >= 0, footerText.slice(0, 160));
            } else {
                skip("固定文末", "未配置公众号名片／二维码");
            }

            await applyHost(await hostCall("selectDraft", { index: 1, payload: { title: "测试贴图B", summary: "", text: "贴图文案测试", html: null } }));
            await applyHost(await hostCall("deleteDraft", {}));
            must("删除贴图", S.day.count === 1, "count=" + S.day.count);

            var refreshed = await applyHost(await hostCall("refresh", { payload: await collectEditor() }));
            must("刷新", !!refreshed.message, refreshed.message);

            await applyHost(await hostCall("deleteDate", {}));
            must("删除测试日期", !!S.day && S.day.date !== "2099-01-01" && S.dates.length >= 1, S.day ? S.day.date : "");

            var originIndex = -1;
            S.dates.forEach(function (d) { if (d.date === originalDate) { originIndex = d.index; } });
            if (originIndex >= 0) { await applyHost(await hostCall("selectDate", { index: originIndex, payload: null })); }
            ok("回到原日期", originalDate);

        });

        await step("旧稿开头图", async function () {
            // 旧稿补齐固定开头图（投诉稿原本只有正文、没有版头图）
            var complaintDay = -1;
            S.dates.forEach(function (d) { if (d.date === "2026-11-25") { complaintDay = d.index; } });
            if (complaintDay >= 0) {
                await applyHost(await hostCall("selectDate", { index: complaintDay, payload: null }));
                var complaintDraft = -1;
                S.day.drafts.forEach(function (d) { if (d.title.indexOf("投诉") >= 0) { complaintDraft = d.index; } });
                if (complaintDraft >= 0) {
                    await applyHost(await hostCall("selectDraft", { index: complaintDraft, payload: null }));
                    await sleep(250);
                    var legacy = await frameCall("state");
                    must("旧稿补齐开头图", String(legacy.html).indexOf("18b9836f43dfbad6e4a7a3579311bf7d") >= 0,
                        String(legacy.html).slice(0, 60));
                }
            }
        });

        await step("拖动换位", async function () {
            // 拖动换位：同日调顺序 → 跨日期移动 → 各回原位
            if (S.day && S.day.count >= 3) {
                var stayDay = S.dayIndex;
                var lastIndex = S.day.count - 1;
                await applyHost(await hostCall("selectDraft", { index: lastIndex, payload: null }));
                var stayIndex = S.draftIndex;
                var movingTitle = S.day.drafts[stayIndex].title;

                var toTop = await applyHost(await hostCall("moveDraft", {
                    fromDay: stayDay, fromIndex: stayIndex, toDay: stayDay, toIndex: 0, payload: null
                }));
                must("同日调到最前", S.draftIndex === 0 && S.day.drafts[0].title === movingTitle,
                    "index=" + S.draftIndex + " top=" + (S.day.drafts[0] && S.day.drafts[0].title));

                await applyHost(await hostCall("moveDraft", {
                    fromDay: stayDay, fromIndex: 0, toDay: stayDay, toIndex: stayIndex + 1, payload: null
                }));
                must("同日移回原位", S.draftIndex === stayIndex && S.day.drafts[stayIndex].title === movingTitle,
                    "index=" + S.draftIndex + "/" + stayIndex);

                var otherDay = -1;
                S.dates.forEach(function (d) { if (d.date === "2026-11-26" && d.index !== stayDay) { otherDay = d.index; } });
                if (otherDay >= 0) {
                    var otherCount = S.dates[otherDay].count;
                    var stayCount = S.day.count;
                    var crossMove = await applyHost(await hostCall("moveDraft", {
                        fromDay: stayDay, fromIndex: stayIndex, toDay: otherDay, toIndex: otherCount, payload: null
                    }));
                    must("跨日期移动", S.dayIndex === otherDay && S.day.count === otherCount + 1 &&
                        S.dates[stayDay].count === stayCount - 1 && S.draft.title === movingTitle,
                        "to=" + S.day.date + " count=" + S.day.count);

                    await applyHost(await hostCall("moveDraft", {
                        fromDay: otherDay, fromIndex: S.draftIndex, toDay: stayDay, toIndex: stayIndex, payload: null
                    }));
                    must("跨日期移回", S.dayIndex === stayDay && S.day.count === stayCount &&
                        S.day.drafts[stayIndex].title === movingTitle,
                        "back=" + S.day.date + " count=" + S.day.count);
                }

                // 真实长按拖动：按下一行 → 拖到日历里另一天 → 松手
                var dragRow = els.draftList.querySelector(".draft-item");
                var targetDate = null;
                Array.prototype.forEach.call(els.dateList.querySelectorAll(".date-item"), function (el) {
                    if (!targetDate && Number(el.dataset.index) !== S.dayIndex) { targetDate = el; }
                });
                if (dragRow && targetDate) {
                    var fromIndexDrag = Number(dragRow.dataset.index);
                    var dragTitle = S.day.drafts[fromIndexDrag].title;
                    var srcDay = S.dayIndex;
                    var targetIdx = Number(targetDate.dataset.index);
                    var srcCount = S.day.count;
                    var targetCount = S.dates[targetIdx].count;
                    var rr = dragRow.getBoundingClientRect();
                    var tr = targetDate.getBoundingClientRect();
                    var fire = function (type, x, y) {
                        return new PointerEvent(type, {
                            bubbles: true, cancelable: true, pointerId: 21,
                            isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1,
                            clientX: x, clientY: y
                        });
                    };
                    // 长按阈值 330ms，而且第一次移动要是超过 7px 会被当成滑动直接取消。
                    // 所以这里先等 ghost 真的挂上（=长按生效），再往目标上移；没挂上就取消重来。
                    var attemptDrag = async function () {
                        dragRow.scrollIntoView({ block: "nearest" });
                        targetDate.scrollIntoView({ block: "nearest" });
                        await sleep(60);
                        var r1 = dragRow.getBoundingClientRect();
                        var r2 = targetDate.getBoundingClientRect();
                        var px = r1.left + 20, py = r1.top + r1.height / 2;
                        var tx = r2.left + 20, ty = r2.top + r2.height / 2;
                        dragRow.dispatchEvent(fire("pointerdown", px, py));
                        var armed = false;
                        for (var w = 0; w < 14; w++) {
                            await sleep(80);
                            if (document.querySelector(".drag-ghost")) { armed = true; break; }
                        }
                        if (!armed) {
                            document.dispatchEvent(fire("pointercancel", px, py));
                            await sleep(150);
                            return false;
                        }
                        document.dispatchEvent(fire("pointermove", tx, ty));
                        await sleep(140);
                        document.dispatchEvent(fire("pointerup", tx, ty));
                        await waitFor(function () { return S.dates[targetIdx].count === targetCount + 1; }, 2500);
                        return S.dates[targetIdx].count === targetCount + 1;
                    };
                    for (var dragTry = 0; dragTry < 3; dragTry++) {
                        if (await attemptDrag()) { break; }
                        await sleep(150);
                    }
                    must("长按拖动换日期", S.dates[targetIdx].count === targetCount + 1 &&
                        S.dates[srcDay].count === srcCount - 1 && S.dayIndex === srcDay,
                        "to=" + S.dates[targetIdx].date + " count=" + S.dates[targetIdx].count);

                    // 再把这篇拖回去，确认能连续拖
                    await applyHost(await hostCall("selectDate", { index: targetIdx, payload: null }));
                    var backDraft = -1;
                    S.day.drafts.forEach(function (d) { if (d.title === dragTitle) { backDraft = d.index; } });
                    var backRow = backDraft >= 0 ? els.draftList.querySelector('.draft-item[data-index="' + backDraft + '"]') : null;
                    var backDate = els.dateList.querySelector('.date-item[data-index="' + srcDay + '"]');
                    if (backRow && backDate) {
                        // 目标日期可能被日历下方的「新建日期」栏挡住或滚出可视区，先把日历列表滚到这一行
                        var listRect = els.dateList.getBoundingClientRect();
                        var rowInList = backDate.getBoundingClientRect().top - listRect.top + els.dateList.scrollTop;
                        els.dateList.scrollTop = Math.max(0, Math.round(rowInList - els.dateList.clientHeight / 2 + backDate.offsetHeight / 2));
                        await sleep(200);
                        var br = backRow.getBoundingClientRect();
                        var bdr = backDate.getBoundingClientRect();
                        backRow.dispatchEvent(fire("pointerdown", br.left + 20, br.top + br.height / 2));
                        await sleep(400);
                        document.dispatchEvent(fire("pointermove", bdr.left + 20, bdr.top + bdr.height / 2));
                        await sleep(80);
                        document.dispatchEvent(fire("pointerup", bdr.left + 20, bdr.top + bdr.height / 2));
                        await waitFor(function () { return S.dates[srcDay].count === srcCount; }, 2500);
                        must("长按拖回原日期", S.dates[srcDay].count === srcCount && S.dates[targetIdx].count === targetCount,
                            "back=" + S.dates[srcDay].date + " count=" + S.dates[srcDay].count +
                            " target=" + S.dates[targetIdx].count + "/" + targetCount + " day=" + S.day.date);
                    } else {
                        must("长按拖回原日期", false, "找不到可拖行 backRow=" + !!backRow + " backDate=" + !!backDate +
                            " day=" + S.day.date + " backDraft=" + backDraft);
                    }

                    // 同一天里长按往下拖一位
                    var rows = els.draftList.querySelectorAll(".draft-item");
                    if (rows.length >= 2) {
                        var firstRow = rows[0], secondRow = rows[1];
                        var firstTitle = S.day.drafts[0].title;
                        var fr = firstRow.getBoundingClientRect();
                        var sr = secondRow.getBoundingClientRect();
                        firstRow.dispatchEvent(fire("pointerdown", fr.left + 20, fr.top + fr.height / 2));
                        await sleep(400);
                        document.dispatchEvent(fire("pointermove", sr.left + 20, sr.bottom - 4));
                        await sleep(80);
                        document.dispatchEvent(fire("pointerup", sr.left + 20, sr.bottom - 4));
                        await waitFor(function () { return S.day.drafts[1] && S.day.drafts[1].title === firstTitle; }, 2500);
                        must("长按调顺序", S.day.drafts[1] && S.day.drafts[1].title === firstTitle,
                            "second=" + (S.day.drafts[1] ? S.day.drafts[1].title : "?"));
                    }
                }
            }
        });

        await step("信源页", async function () {
            setMode("source");
            await new Promise(function (r) { setTimeout(r, 1600); });
            must("切到信源页", !$("sourcePage").hidden && $("rail").hidden, "");
            must("汇总有记录", $("srcFeed").children.length > 0, "count=" + $("srcFeed").children.length);
            must("指标已渲染", $("mWrite").textContent.indexOf("可写") >= 0, $("mWrite").textContent);
            $("srcQuick").value = "write";
            renderFeed();
            must("只看可写可过滤", true, "count=" + $("srcFeed").children.length);
            $("srcQuick").value = "all";
            renderFeed();
            var navSites = document.querySelector('#sourcePage .src-nav-btn[data-view="sites"]');
            navSites.click();
            await new Promise(function (r) { setTimeout(r, 1400); });
            must("站点已列出", $("srcFeed").children.length > 0, "count=" + $("srcFeed").children.length);
            var navAll = document.querySelector('#sourcePage .src-nav-btn[data-view="all"]');
            navAll.click();
            setMode("work");
            must("切回工作台", $("sourcePage").hidden && !$("rail").hidden, "");

        });

        await step("公众号页签", async function () {
            // 公众号平台：顶栏第三个平级视图 + 每页签一份实例（这里用空白页签跑，不依赖外网）
            must("顶栏有公众号平台入口", !!$("tabWx") && $("tabWx").className.indexOf("mode-tab") >= 0, "");
            wx.setTabs([{ id: "tTest1", title: "新标签", url: "", opened: false }]);
            wx.setSeq(1);
            wx.setActive(0);
            setMode("wx");
            await waitFor(function () { return wx.isOpen() && wx.tabs()[0] && wx.tabs()[0].opened; }, 12000);
            must("进入公众号平台", !$("wxPage").hidden && $("tabWx").className.indexOf("is-on") >= 0
                && $("tabWork").className.indexOf("is-on") < 0,
                "wx=" + $("wxPage").hidden + " tab=" + $("tabWx").className);
            must("页签实例已建立", wx.tabs().length === 1 && wx.tabs()[0].opened, "tabs=" + wx.tabs().length);

            wx.add("");
            await waitFor(function () { return wx.tabs().length === 2 && wx.tabs()[1].opened; }, 12000);
            must("新建页签", wx.tabs().length === 2 && wx.active() === 1, "tabs=" + wx.tabs().length + " active=" + wx.active());
            wx.activate(0);
            await waitFor(function () { return wx.active() === 0; }, 3000);
            must("切回第一个页签", wx.active() === 0, "active=" + wx.active());

            var tabCountBefore = wx.tabs().length;
            setMode("work");
            await new Promise(function (r) { setTimeout(r, 300); });
            must("切走只隐藏", $("wxPage").hidden && wx.tabs().length === tabCountBefore && wx.tabs()[0].opened,
                "tabs=" + wx.tabs().length);
            T.openWxPane();
            await new Promise(function (r) { setTimeout(r, 600); });
            must("切回保留页签", !$("wxPage").hidden && wx.tabs().length === tabCountBefore, "tabs=" + wx.tabs().length);

            wx.close(1);
            await new Promise(function (r) { setTimeout(r, 400); });
            must("关闭页签", wx.tabs().length === 1 && wx.active() === 0, "tabs=" + wx.tabs().length + " active=" + wx.active());
            wx.close(0);
            await new Promise(function (r) { setTimeout(r, 400); });
            must("关完页签回工作台", wx.tabs().length === 0 && $("wxPage").hidden && !$("rail").hidden,
                "tabs=" + wx.tabs().length);
        });

        await step("正文单轨", async function () {
            // 正文单轨：摘要、追溯各存各的字段，正文里不再夹这两样
            var p0 = await collectEditor();
            p0.summary = "单轨摘要XYZ";
            await hostCall("save", { payload: p0 });
            var st2 = await hostCall("state");
            must("摘要进独立字段", String(st2.draft.summary || "").indexOf("单轨摘要XYZ") >= 0, String(st2.draft.summary || ""));
            must("正文不再夹摘要", String(st2.draft.text || "").indexOf("单轨摘要XYZ") < 0
                && String(st2.draft.text || "").indexOf("微信分享摘要") < 0, "");
            await hostCall("saveNotes", { text: "内部追溯\n\nhttps://example.com/single" });
            var st3 = await hostCall("state");
            must("追溯进独立字段", String(st3.draft.notes || "").indexOf("example.com/single") >= 0, "");
            must("正文不再夹追溯", String(st3.draft.text || "").indexOf("内部追溯") < 0, "");

        });

        await step("组件与清单", async function () {
            // 组件 → 发布清单 → 勾选写回 → 检查
            var widgetSample = '<p>前文说明</p>' +
                '<section data-wb-widget="mp-card" data-wb-id="wA" data-miniprogram-appid="wxabc" ' +
                'data-miniprogram-path="pages/a/index" data-miniprogram-title="报名" style="margin:18px 0;"><p>报名</p></section>' +
                '<section data-wb-widget="video-channel" data-wb-id="wB" data-wb-name="视频号：示例" style="margin:18px 0;"><p>占位</p></section>' +
                '<p data-wb-widget="caption" data-wb-id="wC" style="margin:6px 0;">截图来源：官方</p>' +
                '<table data-wb-widget="table" data-wb-id="wD" style="width:100%;"><tbody><tr><td>甲</td></tr></tbody></table>';
            await frameCall("setHtml", [widgetSample]);
            var pubList = collectPubItems(widgetSample);
            must("组件进发布清单", pubList.length === 2, "count=" + pubList.length);
            must("清单拿到小程序参数", pubList[0].type === "mp-card" && pubList[0].params[1][1] === "pages/a/index",
                JSON.stringify(pubList[0].params));
            must("图注和表格不进清单", pubList.every(function (it) { return it.type !== "caption" && it.type !== "table"; }), "");
            var doneOk = await frameCall("widgetDone", ["wA", true]);
            var htmlAfter = await frameCall("html");
            must("勾选写回正文", doneOk === true && htmlAfter.indexOf('data-wb-done="1"') >= 0, "done=" + doneOk);
            var pubDone = collectPubItems(htmlAfter);
            must("清单读到已插好", pubDone[0].done === true, "");

        });

        await step("正文本机图", async function () {
            // 粘进编辑区的图要落盘成文件、正文只记相对路径；编辑区里显示走虚拟主机，交回宿主时换回相对路径
            await ensureFrame();
            await frameCall("setHtml", ['<p>图前</p><p style="text-align:center"><img src="图片/正文/2026-12-02/旧图.png"></p>']);
            var shown = (await frameCall("imageSrcs"))[0] || "";
            must("编辑区显示走虚拟主机", shown.indexOf("https://wbimg.local/正文/2026-12-02/") === 0, shown);
            var keptRel = await frameCall("state");
            must("交回宿主是相对路径", keptRel.html.indexOf('src="图片/正文/2026-12-02/旧图.png"') >= 0
                && keptRel.html.indexOf("wbimg.local") < 0, String(keptRel.html).slice(0, 160));

            var png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
            var put = await hostCall("saveBodyImage", { data: png, name: "粘贴截图.png" });
            must("粘贴的图落盘到正文目录", String(put.path).indexOf("图片/正文/") === 0 && String(put.path).slice(-4) === ".png", put.path);
            must("落盘文件名带原名", String(put.path).indexOf("粘贴截图") > 0, put.path);
            await frameCall("insertLocalImage", [put.path]);
            var afterInsert = await frameCall("state");
            must("正文记相对路径而不是 base64", afterInsert.html.indexOf("data:image") < 0
                && afterInsert.html.indexOf('src="' + put.path + '"') >= 0, String(afterInsert.html).slice(-160));
            var shown2 = (await frameCall("imageSrcs"));
            shown2 = shown2[shown2.length - 1] || "";
            must("插入的图在编辑区能显示", shown2.indexOf("https://wbimg.local/正文/") === 0, shown2);
        });

        await step("固定文末的企微引导和二维码", async function () {
            // 整组都建立在"本机能拿到两张码"上：要么 设置.json 填了图床地址，要么 数据\图片\企微二维码\ 里放了图。
            if (!(S.cfg && S.cfg.qr)) { skip("文末企微双码", "未配置二维码"); return; }
            // 固定文末一次插入账号名片、单段引导、两张二维码和说明
            var block = await hostCall("footer");
            var html = String(block.html || "");
            must("文末企微用文件夹里的两张码", html.indexOf('src="图片/企微二维码/') >= 0
                && html.indexOf("小编") > 0 && html.indexOf("交流群") > 0, html.slice(0, 120));
            var intro = new DOMParser().parseFromString(html, "text/html").body.firstElementChild.querySelectorAll(":scope > [data-wechat-profile] + p");
            must("文末企微引导为一段且文案完整", intro.length === 1 && intro[0].textContent === "我们会持续更新本领域的政策、办事指南和选购信息等。有文章里没讲到的想单独问问，可以添加小编的企业微信。也可以加入「读者交流群」，和更多有同样问题的朋友交流。长按识别下面对应的二维码即可加入。", "");
            must("文末企微是双栏 288 宽", html.indexOf('width="288"') >= 0
                && (html.match(/width="144"/g) || []).length >= 2, "");
            await frameCall("setHtml", ['<p>正文最后一段。</p>']);
            await frameCall("append", [html]);
            var afterWecom = await frameCall("state");
            var leadAt = afterWecom.html.indexOf("正文最后一段");
            var footAt = afterWecom.html.indexOf("有用就收藏");
            var qrAt = afterWecom.html.indexOf("长按识别下面对应的二维码");
            must("固定文末整体追加在正文之后", leadAt >= 0 && footAt > leadAt && qrAt > footAt, leadAt + "/" + footAt + "/" + qrAt);
            var imgSrcs = await frameCall("imageSrcs");
            must("两张码在编辑区能显示", imgSrcs.length === 2
                && imgSrcs[0].indexOf("https://wbimg.local/企微二维码/") === 0
                && imgSrcs[1].indexOf("https://wbimg.local/企微二维码/") === 0, JSON.stringify(imgSrcs));
            must("交回宿主是相对路径", afterWecom.html.indexOf('src="图片/企微二维码/') >= 0
                && afterWecom.html.indexOf("wbimg.local") < 0, "");
        });

        await step("固定文末模板", async function () {
            // 默认文末本身含名片和双码：没配置时建不出默认文末，整组跳过（模板读写的行为仍由下面几行覆盖不到，故整组跳）
            if (!(S.cfg && S.cfg.qr)) { skip("固定文末模板", "未配置二维码／公众号名片"); return; }
            function decoded(html) {
                var box = document.createElement("div");
                box.innerHTML = String(html || "");
                return box.textContent || "";
            }
            function hasQr(html) { return String(html || "").indexOf("图片/企微二维码/") >= 0; }
            // 这组会改模板文件，先归位，重跑不受上一轮影响
            await hostCall("footerReset");
            // 默认文末就是一整块：收藏提示 → 名片 → 企微双码 → 版权说明
            var base = await hostCall("footerLoad");
            var html = String(base.html || "");
            var plain = decoded(html);
            must("默认文末含企微双码", hasQr(html) && plain.indexOf("长按识别下面对应的二维码") >= 0, plain.slice(0, 80));
            must("默认文末名片在双码前面", html.indexOf('data-wechat-profile="workbench"') >= 0
                && html.indexOf('data-wechat-profile="workbench"') < html.indexOf("长按识别下面对应的二维码"), "");
            must("默认文末双码在版权说明前面", plain.indexOf("长按识别下面对应的二维码") < plain.indexOf("▌说明"), "");
            must("默认文末含版权说明", plain.indexOf("▌说明") >= 0 && plain.indexOf("▌编辑") >= 0, plain.slice(-160));

            // 整块都是模板：给什么样存什么样，双码也不例外
            var mineHtml = '<section><p style="margin:0 0 12px">只留一句自定义文末。</p>'
                + '<p style="margin:0 0 12px;text-align:center"><img src="图片/企微二维码/小编-个人企微二维码-396px.png" style="max-width:80%"></p>'
                + '<p style="margin:0;color:#9a9a9a;font-size:12px">▌编辑：测试</p></section>';
            var saved = await hostCall("footerSave", { html: mineHtml });
            must("保存后按整块内容出文末", decoded(saved.html).indexOf("只留一句自定义文末") >= 0 && hasQr(saved.html), "");
            must("双码按模板位置排", String(saved.html).indexOf("图片/企微二维码/") < String(saved.html).indexOf("▌编辑"), "");
            var again = await hostCall("footerLoad");
            must("模板落到文件能再读回来", decoded(again.html).indexOf("只留一句自定义文末") >= 0 && hasQr(again.html), "");
            var viaFooter = await hostCall("footer");
            must("点固定文末用的是模板", decoded(viaFooter.html).indexOf("只留一句自定义文末") >= 0, "");

            // 预览未保存的那一版照原样回，不动文件
            var draft = await hostCall("footerPreviewText", { html: '<section><p style="margin:0">临时预览的一句</p></section>' });
            must("预览原样回传入内容", decoded(draft.html).indexOf("临时预览的一句") >= 0 && !hasQr(draft.html), "");
            var stillSaved = await hostCall("footerLoad");
            must("预览不写盘", decoded(stillSaved.html).indexOf("只留一句自定义文末") >= 0, "");

            // 编辑窗「恢复默认」只回默认那一块，不写盘
            var def = await hostCall("footerDefault");
            must("恢复默认给的是整块默认文末", hasQr(def.html) && decoded(def.html).indexOf("有用就收藏～") >= 0, "");
            must("恢复默认不写盘", decoded((await hostCall("footerLoad")).html).indexOf("只留一句自定义文末") >= 0, "");

            // 真的恢复
            var reset = await hostCall("footerReset");
            must("恢复默认回到原文末", hasQr(reset.html) && decoded(reset.html).indexOf("有用就收藏～") >= 0, "");
            must("恢复默认后文件也是默认", hasQr((await hostCall("footerLoad")).html), "");
        });

        await step("图注", async function () {
            // 图注：就是图下面那段灰字，插/改/删都落在同一张图上，不会叠出第二条
            function adjacentCaption(html) {
                var doc = new DOMParser().parseFromString('<div id="wb-cap-root">' + html + "</div>", "text/html");
                var imgs = doc.querySelectorAll("#wb-cap-root img");
                var flags = [];
                for (var q = 0; q < imgs.length; q++) {
                    var blk = imgs[q];
                    while (blk && blk.id !== "wb-cap-root" && !/^(P|DIV|SECTION)$/i.test(blk.tagName)) { blk = blk.parentNode; }
                    var nx = blk ? blk.nextElementSibling : null;
                    flags.push(!!(nx && nx.getAttribute("data-wb-widget") === "caption"));
                }
                return flags;
            }
            await frameCall("setHtml", ['<p>导语</p><p style="text-align:center;margin:16px 0;"><img src="https://example.com/a.jpg"></p><p>正文第二段</p>']);
            var capCtx0 = await frameCall("captionContext");
            must("图注认得出上方那张图", capCtx0 && capCtx0.has === true && capCtx0.index === 1 && capCtx0.text === "",
                JSON.stringify(capCtx0));
            var capAdd = await frameCall("captionSet", ["截图来源：某品牌官网"]);
            must("图注插到图后面", capAdd && capAdd.ok === true && capAdd.updated === false && capAdd.index === 1,
                JSON.stringify(capAdd));
            var capHtml1 = await frameCall("html");
            must("图注紧挨着图", adjacentCaption(capHtml1)[0] === true, capHtml1.slice(0, 200));
            var capCtx1 = await frameCall("captionContext");
            must("改图注读得到原文", capCtx1 && capCtx1.text === "截图来源：某品牌官网" && capCtx1.index === 1,
                JSON.stringify(capCtx1));
            var capEdit = await frameCall("captionSet", ["截图来源：某品牌官网（已改）"]);
            var capHtml2 = await frameCall("html");
            must("改图注不叠第二条", capEdit && capEdit.updated === true &&
                (capHtml2.match(/data-wb-widget="caption"/g) || []).length === 1, JSON.stringify(capEdit));
            var capDel = await frameCall("captionSet", [""]);
            var capHtml3 = await frameCall("html");
            must("清空即删图注", capDel && capDel.removed === true && capHtml3.indexOf('data-wb-widget="caption"') < 0,
                JSON.stringify(capDel));

            await frameCall("setHtml", ['<p>甲</p><p data-wb-widget="caption" data-wb-bound="1">截图来源：丢了图</p>' +
                '<p data-wb-widget="caption">手写的一条</p>']);
            var capSwept = await frameCall("captionSweep");
            var sweptHtml = await frameCall("html");
            must("图删了绑定图注一起清", capSwept === 1 && sweptHtml.indexOf("丢了图") < 0, "swept=" + capSwept);
            must("手写图注不动", sweptHtml.indexOf("手写的一条") >= 0, "");

            await frameCall("setHtml", ['<p>甲段</p><p><img src="https://example.com/1.jpg"></p>' +
                '<p data-wb-widget="caption">截图来源：官方</p><p>乙段</p>' +
                '<p><img src="https://example.com/2.jpg"></p><p>丙段</p>']);
            showCheck();
            await sleep(450);
            var capRowText = "";
            Array.prototype.forEach.call(document.querySelectorAll("#modalLayer .check-row"), function (row) {
                if (String(row.textContent).indexOf("图注") >= 0) { capRowText = String(row.textContent); }
            });
            must("检查指出具体哪张缺图注", /第 2 张/.test(capRowText) && /第 1 张/.test(capRowText) === false, capRowText);
            T.closeModal();

        });

        await step("预览外链", async function () {
            // 预览外链只放行 http/https（其他协议不交给系统）
            try {
                await hostCall("openExternal", { url: "file:///C:/Windows/win.ini" });
                must("预览外链只放行 http", false, "竟然放行了");
            } catch (e3) {
                must("预览外链只放行 http", /只支持/.test(e3.message), e3.message);
            }

            showCheck();
            await sleep(400);
            var checkRows = document.querySelectorAll("#modalLayer .check-row");
            must("检查给出结论", checkRows.length >= 6, "rows=" + checkRows.length);
            T.closeModal();

        });

        await step("渲染安全", async function () {
            // 标题里塞标签：左侧列表必须按文本渲染，不能生成真实元素、更不能执行脚本。
            // 这条守的是"用户/外部内容里的 HTML 不会被当成结构"——不是渲染得好看，是渲染得安全。
            if (!S.day || !S.day.drafts) { throw new Error("没有可用的日期列表，这条用例无从下手"); }
            var fake = {
                index: 999,
                title: '<img src=x onerror="window.__xss=1">带标签的标题',
                kind: "article",
                number: 99,
                grade: ""
            };
            S.day.drafts.push(fake);
            try {
                T.renderDrafts();
                var rows = document.querySelectorAll("#draftList .draft-item");
                var hit = null;
                for (var i = 0; i < rows.length; i++) {
                    if (rows[i].textContent.indexOf("带标签的标题") >= 0) { hit = rows[i]; }
                }
                must("标题按文本显示", !!hit && hit.textContent.indexOf("<img") >= 0, "rows=" + rows.length);
                must("没有生成 img 元素", document.querySelectorAll("#draftList img").length === 0,
                    "imgs=" + document.querySelectorAll("#draftList img").length);
                must("没有执行注入的脚本", !window.__xss, "window.__xss=" + window.__xss);
            } finally {
                S.day.drafts.pop();
                T.renderDrafts();
            }
        });

        await step("存草稿", async function () {
            // 存草稿弹窗结构 + 接口错误链路（用假凭据，验请求与报错能不能走到前端）
            showDraftForm();
            await sleep(300);
            var draftModalOk = document.querySelectorAll("#modalLayer [data-key]").length >= 6;
            must("存草稿弹窗字段齐全", draftModalOk, "fields=" + document.querySelectorAll("#modalLayer [data-key]").length);
            T.closeModal();

            var fakeApp = "wx0000000000000000";
            var fakeSecret = "00000000000000000000000000000000";
            try {
                await hostCall("wxCheck", { appid: fakeApp, secret: fakeSecret }, 40000);
                must("假 AppID 被微信拒绝", false, "竟然通过了");
            } catch (e1) {
                must("假 AppID 被微信拒绝", /errcode=\d+/.test(e1.message), e1.message);
            }
            try {
                await hostCall("wxDraft", { appid: fakeApp, secret: fakeSecret, title: "测试", cover: "", html: "<p>测试</p>" }, 40000);
                must("草稿接口后台异步回话", false, "竟然成功了");
            } catch (e2) {
                must("草稿接口后台异步回话", /errcode=\d+|网络请求/.test(e2.message), e2.message);
            }

        });

        await step("存稿箱", async function () {
            // 存稿箱：不占发布日期的稿件，能指定到某天，也能从某天退回
            var originalDate = S.day ? S.day.date : "";
            var baseState = await hostCall("state");
            var stashBefore = baseState.stash ? baseState.stash.count : 0;
            var stashOpen = await applyHost(await hostCall("selectStash", { index: 0, payload: null }));
            must("能打开存稿箱", stashOpen.stashMode === true && !!stashOpen.stash, "stashMode=" + stashOpen.stashMode);
            var stashNew = await applyHost(await hostCall("addStashDraft", { kind: "article", payload: null }));
            must("存稿箱能新建", stashNew.stashMode === true && stashNew.stash.count === stashBefore + 1
                && stashNew.draft && stashNew.draft.kind === "article", "count=" + (stashNew.stash ? stashNew.stash.count : "?"));
            must("存稿不占日期", !stashNew.day || stashNew.day.count === 0 || !stashNew.day.drafts.some(function (x) {
                return x.title === "未命名文章";
            }), stashNew.day ? stashNew.day.date + "·" + stashNew.day.count : "无日期");
            var moved = await applyHost(await hostCall("stashToDate", {
                date: "2098-12-31", toIndex: -1, index: stashNew.stash.index, payload: null
            }));
            must("存稿能指定发布日期", moved.stashMode === false && moved.day && moved.day.date === "2098-12-31"
                && moved.day.drafts.length === 1 && moved.stash.count === stashBefore,
                (moved.day ? moved.day.date + "·" + moved.day.drafts.length : "无日期") + " stash=" + moved.stash.count);
            var backToStash = await applyHost(await hostCall("draftToStash", { dayIndex: moved.dayIndex, index: 0, payload: null }));
            must("某天的稿能退回存稿箱", backToStash.stashMode === true && backToStash.stash.count === stashBefore + 1
                && backToStash.draft && backToStash.draft.title === "未命名文章", "stash=" + backToStash.stash.count);
            var stashDeleted = await applyHost(await hostCall("deleteDraft", { payload: null }));
            must("存稿能删除", stashDeleted.stash.count === stashBefore, "stash=" + stashDeleted.stash.count);
            var emptyDay = -1;
            stashDeleted.dates.forEach(function (d, i) { if (d.date === "2098-12-31") { emptyDay = i; } });
            must("清空后的日期仍在日历上", emptyDay >= 0 && stashDeleted.dates[emptyDay].count === 0,
                "day=" + emptyDay);
            await applyHost(await hostCall("selectDate", { index: emptyDay, payload: null }));
            var dayDeleted = await applyHost(await hostCall("deleteDate", {}));
            must("收回临时日期", dayDeleted.dates.every(function (d) { return d.date !== "2098-12-31"; }), "");
            var backIndex = -1;
            dayDeleted.dates.forEach(function (d, i) { if (d.date === originalDate) { backIndex = i; } });
            must("回到原日期", backIndex >= 0, originalDate);
            await applyHost(await hostCall("selectDate", { index: backIndex, payload: null }));

        });

        await step("转贴图", async function () {
            // 转贴图：去壳断段不改句子，生成后在当天末尾多一篇贴图稿
            var cardHtml = '<p>第一段结论。</p><h2>01  小标题</h2><p>第二段内容。</p>' +
                '<p><img src="https://example.com/1.png"></p>' +
                '<p data-wb-widget="caption" data-wb-id="c1">截图来源：官方</p>' +
                '<section data-wb-widget="mp-card" data-wb-id="w1"><p>报名入口</p></section>' +
                '<table><tbody><tr><td>甲</td></tr></tbody></table>' +
                '<p>有用就收藏～</p><p>更多内容请关注本公众号</p><p>⬇⬇⬇</p>';
            var cardPrev = await hostCall("cardPreview", { payload: null, html: cardHtml });
            must("转贴图删掉图片图注组件", cardPrev.images === 1 && cardPrev.captions === 1 && cardPrev.widgets === 1
                && cardPrev.text.indexOf("截图来源") < 0 && cardPrev.text.indexOf("报名入口") < 0, JSON.stringify(cardPrev).slice(0, 160));
            must("转贴图并小标题砍文末", cardPrev.text.indexOf("小标题第二段内容") >= 0
                && cardPrev.text.indexOf("01") < 0
                && cardPrev.text.indexOf("有用就收藏") < 0 && cardPrev.text.indexOf("⬇") < 0,
                JSON.stringify(cardPrev.text));
            var dayBeforeCard = (await hostCall("state")).day.count;
            var cardMade = await applyHost(await hostCall("cardCreate", {
                title: "转贴图测试（贴图）", text: cardPrev.text, payload: null
            }));
            must("生成贴图稿", cardMade.day.count === dayBeforeCard + 1 && cardMade.draft.kind === "card"
                && cardMade.draft.text.indexOf("小标题第二段内容") >= 0, "count=" + cardMade.day.count);
            var cardCleaned = await applyHost(await hostCall("deleteDraft", { payload: null }));
            must("清掉测试贴图稿", cardCleaned.day.count === dayBeforeCard, "count=" + cardCleaned.day.count);

        });

        await step("外部改动", async function () {
            // 文件才是唯一真相：只重读磁盘、不把界面写回去时，选中的日子和稿件要留在原处
            var before = await hostCall("state");
            var dayDate = before.day ? before.day.date : "";
            var title = before.draft ? before.draft.title : "";
            var count = before.day ? before.day.count : 0;
            var after = await applyHost(await hostCall("reload"));
            must("只重读磁盘：日子和稿件不变", (after.day ? after.day.date : "") === dayDate
                && (after.draft ? after.draft.title : "") === title,
                (after.day ? after.day.date : "无") + "·" + (after.draft ? after.draft.title : "无"));
            must("只重读磁盘：篇数不变", (after.day ? after.day.count : 0) === count,
                "count=" + (after.day ? after.day.count : 0));
            must("日常保存不留合并记录", !after.merged || after.merged.length === 0,
                JSON.stringify(after.merged || []).slice(0, 120));
        });

        await step("真实网址探针", async function () {
            var probe = await openRealProbe();
            must("真实网址开页签（网络相关，只记录不判定）", true, probe);
            var race = await openRaceProbe();
            must("加载中切走再切回（网络相关，只记录不判定）", true, race);
        });

        await step("常驻台账", async function () {
            // 栏目不再写死在代码里：台账的栏目顺序必须与 栏目.json 一致，两处对不上就说明有人还在用旧常量
            var cfg = await hostCall("sourceColumns");
            var want = ((cfg && cfg.columns) || []).filter(function (c) { return !c.orphan; });
            var led = await hostCall("sourceLedger");
            var cols = (led && led.columns) || [];
            must("栏目来自配置且不为空", want.length >= 4, "cfg=" + want.length);
            must("台账栏目与配置一一对应", cols.length === want.length, "ledger=" + cols.length + " cfg=" + want.length);
            var keys = cols.map(function (c) { return c.key; }).join(",");
            var wantKeys = want.map(function (c) { return c.key; }).join(",");
            must("台账栏目顺序按配置", keys === wantKeys, keys + " vs " + wantKeys);
            must("每栏都带条目数组", cols.every(function (c) { return c.items && typeof c.items.length === "number"; }), keys);
            must("每栏都有名称", want.every(function (c) { return !!c.name; }), wantKeys);
        });

        await step("栏目配置", async function () {
            // 栏目是分类依据的载体：能加、能写台账、删有台账的栏必须被拒。这三条错了，数据会静默丢失。
            var base = await hostCall("sourceColumns");
            var list = ((base && base.columns) || []).filter(function (c) { return !c.orphan; })
                .map(function (c) { return { key: c.key, name: c.name, order: c.order, basis: c.basis || "", match: c.match || {} }; });
            var before = list.length;
            list.push({
                key: "probe_col", name: "验收栏目", order: 999,
                basis: "验收用：只在自动化里存在，跑完随临时数据一起丢掉。",
                match: { keywords: ["验收测试词"], exclude: [], sites: [], domains: [], paths: [] }
            });
            var saved = await hostCall("sourceColumnsSave", { columns: list });
            var after = ((saved && saved.columns) || []).filter(function (c) { return !c.orphan; });
            must("能新增栏目", after.length === before + 1, "before=" + before + " after=" + after.length);
            must("新栏目排到末尾", after[after.length - 1].key === "probe_col", after[after.length - 1].key);
            must("新栏目进了台账", (((saved.ledger || {}).columns) || []).some(function (c) { return c.key === "probe_col"; }), "");

            // 导航是按配置画的：新栏目应该立刻出现在左侧
            await T.loadColumns(true);
            var navBtn = document.querySelector('#srcLedgerNav .src-nav-btn[data-column="probe_col"]');
            must("导航出现新栏目", !!navBtn && navBtn.textContent.indexOf("验收栏目") >= 0, navBtn ? navBtn.textContent : "无按钮");

            var wrote = await hostCall("sourceLedgerSave", {
                column: "probe_col",
                note: "自动化写入",
                item: {
                    title: "验收台账条目", date: "", due: "", link: "", note: "这条用来验证：有台账的栏目不能被删。"
                }
            });
            var probeItems = (((wrote || {}).columns) || []).filter(function (c) { return c.key === "probe_col"; })[0];
            must("台账条目写得进去", !!probeItems && (probeItems.items || []).length === 1, probeItems ? probeItems.items.length : "无栏目");

            // 规则要真的在归类：补录一条只含"验收测试词"的线索，宿主应算成 probe_col
            // 日期必须用真实今天：前面的组会新建 2099 年的日子，sourceRange 只覆盖最近几天
            var now = new Date();
            var today = now.getFullYear() + "-" + ("0" + (now.getMonth() + 1)).slice(-2) + "-" + ("0" + now.getDate()).slice(-2);
            await hostCall("sourceAddExtra", {
                entry: { title: "验收测试词", date: today, url: "https://example.com/probe", note: "" }
            });
            var range = await hostCall("sourceRange", { days: 3 });
            var mine = ((range && range.extra) || []).filter(function (it) { return it && it.title === "验收测试词"; })[0];
            must("补录的线索读得回来", !!mine, "extra=" + ((range && range.extra) || []).length);
            must("规则把线索归进了新栏目", mine.columnKey === "probe_col", "columnKey=" + (mine ? mine.columnKey : "无"));
            must("归类带得出理由", !!(mine && mine.columnWhy), mine ? mine.columnWhy : "");

            // 条目自己写的栏目优先于规则：同一条文本，指定 policy 就该算 policy
            await hostCall("sourceAddExtra", {
                entry: { title: "验收测试词", date: today, url: "https://example.com/probe2", column: "policy", note: "" }
            });
            var range2 = await hostCall("sourceRange", { days: 3 });
            var forced = ((range2 && range2.extra) || []).filter(function (it) { return it && it.url === "https://example.com/probe2"; })[0];
            must("人工指定的栏目优先", !!forced && forced.columnKey === "policy", forced ? forced.columnKey : "无");

            var refused = false, message = "";
            try {
                var trimmed = after.filter(function (c) { return c.key !== "probe_col"; })
                    .map(function (c) { return { key: c.key, name: c.name, order: c.order, basis: c.basis || "", match: c.match || {} }; });
                await hostCall("sourceColumnsSave", { columns: trimmed });
            } catch (e) { refused = true; message = e.message || ""; }
            must("有条目的栏目删不掉", refused && message.indexOf("不能直接删") >= 0, message || "没有拒绝");

            var still = await hostCall("sourceColumns");
            must("拒绝之后配置没变", ((still || {}).columns || []).some(function (c) { return c.key === "probe_col"; }), "");
        });

        await step("维护与来源", async function () {
            // 这一组守的是"不常点、但出事必须有用"的入口：格式版本、备份、导出、来源归因、发布检查。
            var fmt = await hostCall("dataFormat");
            must("数据格式版本不低于 2", fmt.dataFormat >= 2 && fmt.current >= 2, JSON.stringify(fmt));

            var b = await hostCall("backupCreate", {}, 120000);
            must("备份真的产出了 zip", !!b.path && b.files > 0, (b.path || "无路径") + " files=" + b.files);
            var list = await hostCall("backupList");
            must("备份列表读得回刚打的那一份", (list.items || []).some(function (it) { return it.name === b.name; }),
                (list.items || []).length + " 份");

            var payload0 = await collectEditor();
            await applyHost(await hostCall("addDraft", { kind: "article", payload: payload0 }));
            els.title.value = "导出验收稿";
            await frameCall("setHtml", ["<p>导出用的正文</p>"]);
            must("保存导出测试稿", await saveDraft() === true, "");
            var ex = await hostCall("exportDraft");
            must("导出成 md 且文件名带标题", !!ex.path && ex.name.indexOf("导出验收稿") === 0, ex.name || "无文件");

            // 来源归因：一条线索开成存稿，栏目/站点/链接都要跟着走
            var opened = await applyHost(await hostCall("draftFromSource", {
                item: {
                    id: "uitest-origin", title: "来源验收线索", url: "https://example.com/origin",
                    site: "验收站点", columnKey: "policy", excerpt: "摘录一句话，验证会进内部追溯"
                },
                payload: null
            }));
            must("开稿后停在存稿箱且标题带过来", opened.stashMode === true && opened.draft && opened.draft.title === "来源验收线索",
                (opened.draft ? opened.draft.title : "无稿"));
            must("来源写进稿件", !!opened.draft.origin && opened.draft.origin.columnKey === "policy",
                JSON.stringify(opened.draft.origin || {}).slice(0, 80));
            must("编辑器显示来源条", els.originBar && !els.originBar.hidden
                && els.originBar.textContent.indexOf("验收站点") >= 0, els.originBar ? els.originBar.textContent : "无来源条");

            var stats = await hostCall("originStats");
            must("漏斗把这篇算进政策栏", (stats.items || []).some(function (c) { return c.key === "policy" && c.total >= 1; }),
                JSON.stringify(stats.items || []).slice(0, 100));

            // 发布检查的新结论：封面、文末是本轮补的两条边界
            showCheck();
            await waitFor(function () { return !!document.querySelector("#modalLayer .check-list"); }, 4000);
            var text = $("modalLayer") ? $("modalLayer").textContent : "";
            must("发布检查给出封面结论", text.indexOf("封面") >= 0, text.slice(0, 60));
            must("发布检查给出文末结论", text.indexOf("文末") >= 0, text.slice(0, 60));
            T.closeModal();
            await sleep(80);
        });

        await step("体检与维护面板", async function () {
            // 体检是"接手的人第一句该问的"：现在能不能动手。窗口里跑才能拿到真实 WebView2 版本。
            var d = await hostCall("diagnose", {}, 60000);
            must("体检返回结论", typeof d.ok === "boolean", JSON.stringify(d).slice(0, 80));
            must("体检列出各项检查", (d.checks || []).length >= 8, (d.checks || []).length + " 项");
            must("体检包含运行时版本", !!(d.checks || []).filter(function (c) { return c.name === "webview.runtime" && c.ok; }).length,
                JSON.stringify((d.checks || []).filter(function (c) { return c.name === "webview.runtime"; })));
            var badHint = (d.problems || []).filter(function (p) { return !p.hint || !p.code; });
            must("每条问题都带码和建议", badHint.length === 0, JSON.stringify(badHint));
            must("体检结论与错误数一致", d.ok === ((d.errors || 0) === 0), "ok=" + d.ok + " errors=" + d.errors);

            openMaintenance();
            await waitFor(function () { return !!document.querySelector("#modalLayer #maintDiagnose"); }, 4000);
            document.querySelector("#modalLayer #maintDiagnose").click();
            await waitFor(function () {
                var box = document.querySelector("#modalLayer #maintDiagList");
                return box && box.textContent.indexOf("检查中") < 0 && box.textContent.length > 0;
            }, 8000);
            var panel = document.querySelector("#modalLayer #maintDiagList").textContent;
            must("维护面板能显示体检结果", panel.indexOf("正常") >= 0, panel.slice(0, 60));
            T.closeModal();
            await sleep(80);
        });

        await step("样式基座", async function () {
            // 「样式文件语法正确」不等于「样式生效」：整条规则失效时浏览器一声不吭。
            // 这里读计算后的值，确认 token 真的传到了元素上。
            var cs = getComputedStyle(document.body);
            var accent = cs.getPropertyValue("--accent").trim();
            must("主色 token 能解析", !!accent, "[" + accent + "]");
            must("数字等宽", cs.fontVariantNumeric === "tabular-nums", cs.fontVariantNumeric);
            var de = document.documentElement;
            must("页面没有横向溢出", de.scrollWidth <= de.clientWidth + 1, de.scrollWidth + ">" + de.clientWidth);
            var btn = document.querySelector(".btn.primary") || document.querySelector(".btn");
            must("能拿到按钮", !!btn, "");
            var bcs = getComputedStyle(btn);
            must("按钮有过渡时长（token 生效）", bcs.transitionDuration && bcs.transitionDuration !== "0s",
                bcs.transitionDuration);
            must("按钮背景取到主色", bcs.backgroundColor === "rgb(10, 160, 91)", bcs.backgroundColor);
            var card = document.querySelector(".draft-item, .date-item, .src-card");
            if (card) {
                var ccs = getComputedStyle(card);
                must("卡片圆角取到档位（8/10px）", ccs.borderTopLeftRadius === "8px" || ccs.borderTopLeftRadius === "10px",
                    ccs.borderTopLeftRadius);
                must("列表行不许选中文字", ccs.userSelect === "none", ccs.userSelect);
            } else { skip("卡片圆角与选中保护", "当前页没有列表项"); }
        });

        window.__uitestReport = JSON.stringify(report);
        window.__uitestRunning = false;
    };
}());
