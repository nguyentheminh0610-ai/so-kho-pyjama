/* ================= Ô TÌM KIẾM ĐƠN TỔNG (chủ shop chốt 23/12/2026) =================
   Lý do: trước đây muốn biết 1 mã vận đơn "đi chưa, hoàn về chưa, trên sàn ra sao" phải mở lần lượt Tích đơn đi,
   Tích đơn hoàn, Trùng, Chưa đóng, Lỗi kho và gõ vào 5 ô "Tìm mã đơn…" riêng. Ô này gom 1 chỗ: gõ / quét 1 mã,
   hiện DÒNG THỜI GIAN của mã đó từ sàn -> kho -> hãng -> hoàn -> tích hoàn.
   CHỈ ĐỌC, không ghi gì. Dùng chung nguồn với tab Đơn tồn (don-ton.js) nhưng không đụng tới lượt quét.
   Nguồn: warehouse_live_orders (đơn sàn 10 ngày + huỷ + hãng đã lấy), warehouse_unpacked_log, warehouse_outbound_checks,
   warehouse_outbound_dup_log, platform_returns_feed (phiếu trả Sapo), warehouse_return_checks, warehouse_return_dup_log,
   warehouse_notices (gửi bù / việc cần làm), warehouse_error_log.
   Giới hạn bước 1 (chủ shop chấp nhận 23/12/2026): trạng thái sàn chỉ có cho đơn 10 ngày gần đây. Mã cũ hơn thì dòng
   "Trên sàn" ghi "không rõ" kèm nút mở Sapo. Bước 2 (nếu cần): bảng chỉ mục 60-90 ngày do job PC ghi. */
window.TraCuu = (function(){
  "use strict";
  var K, box, inp, out, live = null, liveAt = 0, seq = 0;
  var SAN = { shopee:"Shopee", tiktok:"TikTok" };
  /* tên trạng thái đúng như trên sàn (trùng don-ton.js) */
  var TT = {
    cho:{ shopee:"Đã xử lý", tiktok:"Đang chờ lấy hàng" }, moi:{ shopee:"Chưa xử lý", tiktok:"Đang chờ vận chuyển" },
    huy:{ shopee:"Đã hủy", tiktok:"Đã hủy" }, delivering:{ shopee:"Đang giao", tiktok:"Đang vận chuyển" }, delivered:{ shopee:"Đã giao", tiktok:"Đã giao" }
  };
  var TT_SAPO = { delivering:"delivering", delivered:"delivered", returning:"Đang hoàn về", returned:"Đã hoàn về kho", cancelled:"Đã huỷ", pending:"delivering" };
  var REASON = { het_hang:"Hết hàng", loi_hang:"Lỗi hàng", khac:"Khác" };
  var ERR = { giao_nham:"Giao nhầm hàng", giao_thieu:"Giao thiếu hàng", khac:"Lỗi khác" };
  /* loại phiếu trả Sapo (platform_returns_feed.return_type) */
  var LOAI = { delivery_failed:"Giao không thành công", customer_return:"Khách trả hàng", return:"Khách trả hàng", refund:"Hoàn tiền", cancel:"Huỷ đơn", cancelled:"Huỷ đơn" };
  function loai(t){ return t ? (LOAI[t] || t) : ""; }

  function e(s){ return K.escapeHtml(s == null ? "" : String(s)); }
  function enc(s){ return encodeURIComponent(s); }
  function gio(ts){ if(!ts) return ""; var d = new Date(ts); return K.fmtDayShort(K.dateStr(d)) + " " + K.fmtTime(ts); }
  function ngay(s){ return s ? K.fmtDayShort(String(s).slice(0, 10)) : ""; }
  function mq(o){ return String((o.hoa_toc ? o.ma : o.mvd) || "").trim().toUpperCase(); }
  function ai(r){ if(!r) return ""; var a = [r.staff, r.co_staff ? "+ " + r.co_staff : ""].filter(Boolean).join(" "); return a ? " · " + a : ""; }

  /* ---------- đọc đơn trên sàn (dùng lại bản tải trong 60 giây) ---------- */
  function docSan(){
    if(live && Date.now() - liveAt < 60000) return Promise.resolve(live);
    return K.sbGet("warehouse_live_orders?id=eq.1&select=quet_luc,don,huy,da_di").catch(function(){
      return K.sbGet("warehouse_live_orders?id=eq.1&select=quet_luc,don,huy");
    }).then(function(r){
      var row = (r && r[0]) || { don:[], huy:[], da_di:{} }, d = { quet:row.quet_luc, byMvd:{}, byMa:{}, huy:{}, huyMa:{}, di:{} };
      (row.don || []).forEach(function(o){ var c = mq(o); if(c) d.byMvd[c] = o; if(o.ma) d.byMa[String(o.ma).toUpperCase()] = o; });
      (row.huy || []).forEach(function(o){ var c = o.mvd ? mq(o) : ""; if(c) d.huy[c] = o; if(o.ma) d.huyMa[String(o.ma).toUpperCase()] = o; });
      Object.keys(row.da_di || {}).forEach(function(s){ Object.keys(row.da_di[s]).forEach(function(t){ (row.da_di[s][t] || []).forEach(function(c){ d.di[String(c).toUpperCase()] = { san:s, tt:t }; }); }); });
      live = d; liveAt = Date.now(); return d;
    });
  }

  /* ---------- tra 1 mã: gom mọi nguồn ---------- */
  function tra(c){
    var q = "code=eq." + enc(c), il = "ilike.*" + enc(c) + "*";
    return docSan().then(function(d){
      var don = d.byMvd[c] || d.byMa[c] || null, huy = d.huy[c] || d.huyMa[c] || null;
      /* gõ mã đơn hàng thì tra kho bằng mã vận đơn tương ứng (kho quét mã vận đơn, trừ hoả tốc) */
      var codes = [c]; [don, huy].forEach(function(o){ if(o && o.mvd && String(o.mvd).toUpperCase() !== c) codes.push(String(o.mvd).toUpperCase()); });
      var inQ = "code=in.(" + codes.map(function(x){ return '"' + x + '"'; }).join(",") + ")";
      var feedQ = "or=(return_tracking.in.(" + codes.join(",") + "),outbound_tracking.in.(" + codes.join(",") + "),order_name.eq." + enc(c) + ")";
      return Promise.all([
        K.sbGet(K.T_UNPACKED + "?" + inQ + "&select=code,reason,note,staff,scan_date,created_at&order=created_at.asc"),
        K.sbGet(K.T_OUTBOUND + "?" + inQ + "&select=code,platform,staff,co_staff,scanned_at&order=scanned_at.asc"),
        K.sbGet("warehouse_outbound_dup_log?" + inQ + "&select=code,staff,at,first_staff,first_scanned_at&order=at.asc").catch(function(){ return []; }),
        K.sbGet("platform_returns_feed?" + feedQ + "&select=order_name,platform,return_type,shipment_status,returned_at,created_on,return_tracking,outbound_tracking,qty,resolved_at&order=id.desc"),
        K.sbGet(K.T_RETURNS + "?" + inQ + "&select=code,platform,staff,scanned_at,return_type,order_status,has_problem,problem_type&order=scanned_at.asc"),
        K.sbGet("warehouse_return_dup_log?" + inQ + "&select=code,staff,at,first_staff,first_scanned_at&order=at.asc").catch(function(){ return []; }),
        K.sbGet("warehouse_notices?or=(order_code." + il + ",content." + il + ")&select=category,order_code,content,link_url,staff,done,created_at&order=created_at.desc&limit=10").catch(function(){ return []; }),
        K.sbGet("warehouse_error_log?" + inQ + "&select=code,error_type,detail_reason,reason,staff,created_at&order=created_at.asc").catch(function(){ return []; })
      ]).then(function(r){
        var di = null; codes.forEach(function(x){ if(!di && d.di[x]) di = d.di[x]; });
        return { c:c, codes:codes, quet:d.quet, don:don, huy:huy, di:di, chua:r[0] || [], tich:r[1] || [], tichTrung:r[2] || [], feed:r[3] || [], hoan:r[4] || [], hoanTrung:r[5] || [], notices:r[6] || [], loi:r[7] || [] };
      });
    });
  }

  /* ---------- xếp thành dòng thời gian ---------- */
  function dong(cls, icon, tieuDe, chiTiet, ts){
    return '<div class="tc-r tc-' + cls + '"><span class="tc-i">' + icon + '</span><div class="tc-b"><div class="tc-t">' + tieuDe + '</div>' +
      (chiTiet ? '<div class="tc-d">' + chiTiet + '</div>' : "") + '</div>' + (ts ? '<span class="tc-ts">' + e(ts) + '</span>' : "") + '</div>';
  }
  function sanCua(x){
    var o = x.don || x.huy, f = x.feed[0], t = x.tich[0] || x.hoan[0];
    return (o && o.san ? String(o.san).toLowerCase() : "") || (x.di && x.di.san) || (f && f.platform) || (t && t.platform) || "";
  }
  function maDon(x){ var o = x.don || x.huy, f = x.feed[0]; return (o && o.ma) || (f && f.order_name) || ""; }
  function link(href, text){ return '<a class="tc-a" href="' + e(href) + '" target="_blank" rel="noopener">' + e(text) + '</a>'; }

  function ve(x){
    var san = sanCua(x), ma = maDon(x), h = [], tongKet = "";
    var tenSan = SAN[san] || "", badge = san ? '<span class="pill pill-' + e(san) + '">' + e(tenSan) + '</span> ' : "";
    var feedVe = x.feed.filter(function(f){ return f.shipment_status === "returned"; })[0];
    var feedDang = x.feed.filter(function(f){ return f.shipment_status === "returning"; })[0];
    var feedKhac = x.feed[0];

    /* 1. trên sàn */
    if(x.don) h.push(dong(x.don.xu_ly ? "cho" : "moi", "🛒", badge + "Trên sàn: <b>" + e(TT[x.don.xu_ly ? "cho" : "moi"][san] || (x.don.xu_ly ? "Đã xử lý" : "Chưa xử lý")) + "</b>" + (x.don.hoa_toc ? ' <span class="hvk-k b">Hoả tốc</span>' : ""),
      "Mã đơn " + e(x.don.ma) + (x.don.mvd ? " · Mã vận đơn " + e(x.don.mvd) : "") + (x.don.han ? " · Hạn giao hãng " + e(gio(x.don.han)) : ""), gio(x.don.tao)));
    else if(x.huy) h.push(dong("huy", "🛒", badge + "Trên sàn: <b>Đã hủy</b> (huỷ trước khi giao)", "Mã đơn " + e(x.huy.ma) + (x.huy.mvd ? " · Mã vận đơn " + e(x.huy.mvd) : ""), gio(x.huy.huy_luc || x.huy.tao)));
    else if(x.di) h.push(dong("di", "🛒", badge + "Trên sàn: <b>" + e((TT[x.di.tt] || {})[san] || TT_SAPO[x.di.tt] || x.di.tt) + "</b>", "Hãng đã lấy hàng (theo Sapo, 10 ngày gần đây)", ""));
    else if(feedKhac) h.push(dong("kh", "🛒", badge + "Trên sàn: <b>có phiếu trả hàng</b>" + (feedKhac.return_type ? " · " + e(loai(feedKhac.return_type)) : ""), "Mã đơn " + e(feedKhac.order_name) + " · đơn cũ hơn 10 ngày nên không còn trạng thái sàn, xem chi tiết trên Sapo", ngay(feedKhac.created_on)));
    else h.push(dong("kh", "🛒", "Trên sàn: <b>không rõ</b>", "Không thấy trong đơn 10 ngày gần đây trên Sapo (đơn cũ, hoặc gõ sai mã). Mở Sapo để xem.", ""));

    /* 2. phiếu in chưa đóng */
    x.chua.forEach(function(u){ h.push(dong("chua", "🧾", "Đã in phiếu, chưa đóng được: <b>" + e(REASON[u.reason] || u.reason || "") + "</b>", e(u.note || "") + ai(u), gio(u.created_at) || ngay(u.scan_date))); });

    /* 3. tích đơn đi */
    if(x.tich.length) x.tich.forEach(function(t){ h.push(dong("tich", "📤", "Tích đơn đi" + ai(t), x.tich.length > 1 ? "Mã " + e(t.code) : "", gio(t.scanned_at))); });
    else h.push(dong("off", "📤", "Chưa tích đơn đi", x.don && x.don.xu_ly ? "Đơn đang chờ lấy hàng mà kho chưa tích: tìm phiếu / kiện." : "", ""));
    x.tichTrung.forEach(function(t){ h.push(dong("trung", "⚠️", "Quét TRÙNG tích đi" + ai(t), "Lần đầu " + e(gio(t.first_scanned_at)) + (t.first_staff ? " · " + e(t.first_staff) : ""), gio(t.at))); });

    /* 4. hãng đã lấy / đang giao / đã giao */
    if(x.di){
      var nhan = (TT[x.di.tt] || {})[san] || TT_SAPO[x.di.tt] || x.di.tt;
      if(x.di.tt !== "returned" && x.di.tt !== "returning") h.push(dong("di", "🚚", "Hãng vận chuyển: <b>" + e(nhan) + "</b>", "Theo Sapo lúc " + e(gio(x.quet)), ""));
    }

    /* 5. hoàn về */
    if(feedVe) h.push(dong("ve", "↩️", badge + "Sàn báo <b>đã hoàn về kho</b>" + (feedVe.return_type ? " · " + e(loai(feedVe.return_type)) : ""), "Mã đơn " + e(feedVe.order_name) + (feedVe.return_tracking ? " · Mã hoàn " + e(feedVe.return_tracking) : "") + (feedVe.qty ? " · " + e(feedVe.qty) + " cái" : ""), gio(feedVe.returned_at) || ngay(feedVe.created_on)));
    else if(feedDang) h.push(dong("dang", "↩️", badge + "Sàn báo <b>đang hoàn về</b>" + (feedDang.return_type ? " · " + e(loai(feedDang.return_type)) : ""), "Mã đơn " + e(feedDang.order_name) + (feedDang.return_tracking ? " · Mã hoàn " + e(feedDang.return_tracking) : ""), ngay(feedDang.created_on)));
    else if(x.di && (x.di.tt === "returned" || x.di.tt === "returning")) h.push(dong(x.di.tt === "returned" ? "ve" : "dang", "↩️", "Sapo: <b>" + e(TT_SAPO[x.di.tt]) + "</b>", "Chưa có phiếu trả hàng trong bảng hoàn", ""));

    /* 6. tích đơn hoàn */
    if(x.hoan.length) x.hoan.forEach(function(t){
      h.push(dong(t.has_problem ? "trung" : "hoan", "📥", "Tích đơn hoàn" + ai(t) + (t.order_status ? " · " + e(t.order_status) : t.return_type ? " · " + e(t.return_type === "boom" ? "Huỷ / Bom hàng" : "Hoàn trả") : ""),
        (t.has_problem ? "⚠️ Có vấn đề: " + e(t.problem_type || "") : "") + (x.hoan.length > 1 ? " Mã " + e(t.code) : ""), gio(t.scanned_at)));
    });
    else if(feedVe) h.push(dong("trung", "📥", "<b>Chưa quét Tích đơn hoàn</b>", "Sàn báo đã về kho mà kho chưa quét: tìm kiện, quét ở tab Tích đơn hoàn.", ""));
    else if(x.huy && x.tich.length) h.push(dong("trung", "📥", "<b>Chưa quét Tích đơn hoàn</b>", "Đơn huỷ đã tích đi: nhặt lại kiện, bóc, cất kệ, rồi quét Tích đơn hoàn.", ""));
    x.hoanTrung.forEach(function(t){ h.push(dong("trung", "⚠️", "Quét TRÙNG tích hoàn" + ai(t), t.first_scanned_at ? "Lần đầu " + e(gio(t.first_scanned_at)) + (t.first_staff ? " · " + e(t.first_staff) : "") : "", gio(t.at))); });

    /* 7. gửi bù / việc cần làm / lỗi kho */
    x.notices.forEach(function(n){
      h.push(dong(n.category === "gui_don_bu" ? "bu" : "nhac", n.category === "gui_don_bu" ? "🎁" : "📌", (n.category === "gui_don_bu" ? "Đơn gửi bù" : "Việc cần làm") + (n.done ? " (đã xong)" : "") + (n.staff ? " · " + e(n.staff) : ""),
        e(n.content || "") + (n.link_url ? " " + link(n.link_url, "mở link") : ""), gio(n.created_at)));
    });
    x.loi.forEach(function(l){ h.push(dong("loi", "❗", "Lỗi kho: <b>" + e(ERR[l.error_type] || l.error_type || "") + "</b>" + (l.staff ? " · ghi bởi " + e(l.staff) : ""), e([l.detail_reason, l.reason].filter(Boolean).join(" · ")), gio(l.created_at))); });

    /* tổng kết 1 dòng + nút mở */
    if(x.hoan.length) tongKet = "Hàng đã về kho và đã quét nhận.";
    else if(feedVe) tongKet = "Hàng đã về kho nhưng KHO CHƯA QUÉT nhận.";
    else if(feedDang || (x.di && x.di.tt === "returning")) tongKet = "Đang hoàn về, chưa tới kho.";
    else if(x.huy) tongKet = x.tich.length ? "Đơn huỷ nhưng đã đóng và tích đi: nhặt lại kiện." : "Đơn huỷ trước khi đóng: bỏ phiếu.";
    else if(x.di) tongKet = x.di.tt === "delivered" ? "Đã giao thành công cho khách." : "Đã đi, hãng đang giao.";
    else if(x.don) tongKet = x.tich.length ? "Đã đóng, tích đi, chờ hãng lấy." : x.don.xu_ly ? "Đơn chờ lấy hàng, kho chưa đóng." : "Đơn mới, chưa chuẩn bị hàng.";
    else if(x.tich.length) tongKet = "Kho đã tích đi (đơn cũ hơn 10 ngày, không còn trạng thái sàn).";
    else tongKet = "Không có dữ liệu nào cho mã này trong Sổ Kho.";

    var nut = link("https://sometime-official.mysapo.net/admin/orders?query=" + enc(ma || x.c), "Mở Sapo");
    if(san === "tiktok" && ma) nut += " " + link("https://seller-vn.tiktok.com/order/detail?order_no=" + enc(ma), "Mở TikTok");
    if(san === "shopee") nut += " " + link("https://banhang.shopee.vn/portal/sale/order", "Mở Shopee") + ' <span class="tc-sub">(Shopee không mở thẳng theo mã, dán mã vào ô tìm bên đó)</span>';

    out.innerHTML = '<div class="tc-head"><span class="tc-code">' + e(x.c) + '</span>' + (ma && ma.toUpperCase() !== x.c ? ' <span class="tc-sub">mã đơn ' + e(ma) + '</span>' : "") +
      (x.codes.length > 1 ? ' <span class="tc-sub">mã vận đơn ' + e(x.codes.slice(1).join(", ")) + '</span>' : "") +
      '<button type="button" class="tc-x" id="tc-x" aria-label="Đóng">✕</button></div>' +
      '<p class="tc-sum">' + e(tongKet) + '</p><div class="tc-tl">' + h.join("") + '</div><p class="tc-foot">' + nut +
      (x.quet ? ' <span class="tc-sub">· số sàn theo Sapo lúc ' + e(gio(x.quet)) + '</span>' : "") + '</p>';
    out.hidden = false;
    var xb = document.getElementById("tc-x"); if(xb) xb.onclick = dong_lai;
  }
  function dong_lai(){ out.hidden = true; out.innerHTML = ""; inp.value = ""; }

  function tim(raw){
    var n = K.normalizeScanCode(raw), c = n.code;
    if(!c) return;
    if(n.err && !/quá ngắn/.test(n.err)){ K.showToast("tc-toast", "err", n.err); return; }
    var my = ++seq;
    out.hidden = false; out.innerHTML = '<p class="tc-sum tc-wait">Đang tra mã ' + e(c) + '…</p>';
    tra(c).then(function(x){ if(my === seq) ve(x); })
      .catch(function(err){ console.error("tra cứu", err); if(my === seq) out.innerHTML = '<p class="tc-sum tc-err">Không đọc được số liệu cho mã ' + e(c) + '. Kiểm tra mạng rồi thử lại.</p>'; });
  }

  var CSS = ".tc{background:var(--surface);border:1px solid var(--border-soft);border-radius:var(--radius);padding:10px 12px;margin:0 0 12px}" +
    ".tc-row{display:flex;gap:8px;align-items:center}.tc-row input{flex:1;min-width:0;font:inherit;font-size:15px;padding:9px 12px;border:1px solid var(--border);border-radius:10px;background:var(--surface-2);color:var(--ink)}" +
    ".tc-row input:focus{outline:2px solid var(--accent);border-color:var(--accent)}.tc-hint{margin:6px 0 0;font-size:12px;color:var(--ink-3)}" +
    ".tc-out{margin-top:10px;border-top:1px dashed var(--border-soft);padding-top:10px}.tc-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}" +
    ".tc-code{font-family:ui-monospace,Menlo,Consolas,monospace;font-weight:700;font-size:16px;word-break:break-all}.tc-sub{font-size:12px;color:var(--ink-3)}" +
    ".tc-x{margin-left:auto;border:1px solid var(--border);background:var(--surface-2);color:var(--ink-2);border-radius:8px;padding:3px 9px;cursor:pointer;font:inherit}" +
    ".tc-sum{margin:8px 0;font-weight:700;font-size:15px}.tc-wait{color:var(--ink-3);font-weight:600}.tc-err{color:var(--crit-ink)}" +
    ".tc-tl{display:flex;flex-direction:column;gap:6px}.tc-r{display:grid;grid-template-columns:auto 1fr auto;gap:8px;align-items:start;padding:7px 10px;border-radius:10px;background:var(--surface-2);border-left:4px solid var(--border)}" +
    ".tc-i{font-size:16px;line-height:1.3}.tc-t{font-size:14px;line-height:1.35}.tc-d{font-size:12.5px;color:var(--ink-2);margin-top:2px;word-break:break-word}.tc-ts{font-size:12px;color:var(--ink-3);white-space:nowrap}" +
    ".tc-cho,.tc-tich,.tc-hoan,.tc-ve{border-left-color:var(--good);background:var(--good-soft)}.tc-moi,.tc-dang,.tc-chua,.tc-di,.tc-bu,.tc-nhac{border-left-color:var(--warn);background:var(--warn-soft)}" +
    ".tc-huy,.tc-trung,.tc-loi{border-left-color:var(--crit);background:var(--crit-soft)}.tc-off,.tc-kh{border-left-color:var(--border);color:var(--ink-3)}" +
    ".tc-foot{margin:10px 0 0;font-size:13px}.tc-a{font-weight:700;color:var(--accent);text-decoration:none;border:1px solid var(--border);border-radius:8px;padding:3px 9px;margin-right:4px;display:inline-block}.tc-a:hover{background:var(--surface-3)}" +
    "@media (max-width:600px){.tc-r{grid-template-columns:auto 1fr}.tc-ts{grid-column:2;white-space:normal}}";

  function init(k){
    K = k; box = document.getElementById("tc-board"); if(!box) return;
    var st = document.createElement("style"); st.textContent = CSS; document.head.appendChild(st);
    box.innerHTML = '<div class="tc-row"><span style="font-size:18px">🔎</span><input type="search" id="tc-inp" placeholder="Tra cứu 1 mã: gõ / quét mã vận đơn hoặc mã đơn hàng, Enter…" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" />' +
      (K.openScanner ? '<button type="button" class="btn ghost small" id="tc-cam" title="Quét bằng camera">📷</button>' : "") + '</div>' +
      '<p class="tc-hint">Hiện đủ: trạng thái trên sàn → phiếu in → tích đi → hãng giao → hoàn về → tích hoàn → gửi bù / lỗi kho. Chỉ xem, không ghi gì.</p>' +
      '<div class="tc-out" id="tc-out" hidden></div><div class="toast" id="tc-toast"></div>';
    inp = document.getElementById("tc-inp"); out = document.getElementById("tc-out");
    var hen = null;
    inp.addEventListener("keydown", function(ev){ if(ev.key === "Enter"){ ev.preventDefault(); clearTimeout(hen); tim(inp.value); } if(ev.key === "Escape") dong_lai(); });
    inp.addEventListener("input", function(){ clearTimeout(hen); var v = inp.value.trim(); if(!v){ dong_lai(); return; } if(v.length >= 10) hen = setTimeout(function(){ tim(v); }, 700); }); /* máy quét gõ nhanh rồi Enter; gõ tay đủ dài thì tự tra */
    var cam = document.getElementById("tc-cam"); if(cam) cam.addEventListener("click", function(){ K.openScanner(function(code){ inp.value = code; tim(code); }, "tc-toast"); });
    box.hidden = false;
  }
  return { init:init, tim:tim, tra:tra };
})();
