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
