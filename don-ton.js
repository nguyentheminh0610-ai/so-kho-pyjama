/* ================= TAB "ĐƠN TỒN" (chủ shop chốt 23/12/2026) =================
   Kiến thức gốc: .claude/shared/quy-trinh-don-ton-kho.md (cây 10 tình huống, 5 nhóm việc). Sửa một bên thì sửa cả bên kia.
   Bạn kho bấm "Bắt đầu lượt" → quét hết phiếu/kiện còn ở kho → mỗi mã hiện: trạng thái trên SÀN (gốc) → Sổ Kho → VIỆC CẦN LÀM.
   Bấm "Chốt lượt" → đơn sàn còn mà không quét thấy: chưa tích đi = THIẾU phiếu, đã tích đi = TÌM kiện.
   Danh sách mã tồn CHỈ gồm đơn sàn đang chờ lấy hàng (chủ shop chốt 23/12/2026, thay cho bản 22/12 có cộng thêm kiện huỷ đã tích đi chưa về:
   hôm đó 14/21 mã là kiện huỷ cũ làm loãng số). Kiện huỷ do thẻ "Hàng về kho" + tab Tích đơn hoàn lo; quét trúng kiện huỷ trong lượt vẫn xếp Thừa.
   Tab này CHỈ HƯỚNG DẪN, không tự tích đi / tích hoàn. Đơn lấy mốc lúc bắt đầu lượt; đơn xử lý sau đó không tính là thiếu.
   Nhóm của 1 mã được GIỮ theo lúc quét (đóng xong tích đi thì vẫn là "Đóng, đã xong", không nhảy sang "Trùng").
   28/12/2026 (chủ shop chốt): đang quét CHỈ nổi đơn phải xử lý (huỷ, trùng, thừa); đơn Đóng bình thường chỉ báo 1 dòng xanh + đếm số.
   Chốt xong ra 1 danh sách việc: Đóng chỉ hiện số lượng; Huỷ / Trùng / Thiếu / Tìm / Thừa hiện từng mã vận đơn. Huỷ tách khỏi Thừa.
   Lưu: bảng warehouse_ton_luot (09-don-ton.sql) + localStorage. Chưa chạy SQL thì vẫn quét được, chỉ lưu trên máy đó. */
window.DonTon = (function(){
  "use strict";
  var K, root, S = null, D = null, chiXem = false, moXong = false, canhBao = "", luuLoi = false, last = null, dangQuet = {}, lich = null, timer = null, hen = null;
  var KEY = "kho_ton_luot", CU_PHUT = 20;
  var NHOM = [
    ["dong", "Đóng", "Đơn sàn đang chờ, kho có phiếu"],
    ["huy", "Huỷ", "Sàn báo Đã hủy: bỏ ra, không giao"],
    ["trung", "Trùng", "Đã tích đi mà vẫn còn ở kho, hoặc 2 phiếu 1 đơn"],
    ["thieu", "Thiếu", "Đơn sàn đang chờ, kho không thấy phiếu"],
    ["tim", "Tìm", "Đã tích đi nhưng không thấy kiện ở kho"],
    ["thua", "Thừa", "Sàn không cần đi nữa mà còn ở kho"]
  ];
  var TEN = {}; NHOM.forEach(function(n){ TEN[n[0]] = n[1]; });
  var TO = { dong:"KIỂM TRƯỚC KHI ĐÓNG", huy:"ĐƠN HUỶ, KHÔNG GIAO", trung:"ĐƠN TRÙNG", thua:"ĐƠN THỪA" }; /* chữ to lúc quét trúng đơn phải xử lý */
  var SAN = { shopee:"Shopee", tiktok:"TikTok" };
  /* tên trạng thái đúng như trên sàn (chủ shop xác nhận 23/12/2026) */
  var TT = {
    cho:{ shopee:"Đã xử lý", tiktok:"Đang chờ lấy hàng" }, moi:{ shopee:"Chưa xử lý", tiktok:"Đang chờ vận chuyển" },
    huy:{ shopee:"Đã hủy", tiktok:"Đã hủy" }, delivering:{ shopee:"Đang giao", tiktok:"Đang vận chuyển" }, delivered:{ shopee:"Đã giao", tiktok:"Đã giao" }
  };

  /* ---------- LUẬT (hàm thuần, thử riêng được) ----------
     f = { don, huy, di:{san,tt}, tich:{staff,scanned_at}, hoan, ve, bu, hetHang, vuaDong } → { g, san, so, viec, ky } ; g = "" là không thuộc khu này; ky = đơn Đóng nhưng phải hiện chi tiết */
  function xep(f){
    var san = function(k, s){ return SAN[s] + ": " + TT[k][s]; };
    var so = f.tich ? "Đã tích đi" + nguoi(f.tich) : "Chưa tích đi";
    if(f.don && !f.don.xu_ly)
      return { g:"", san:san("moi", f.don.san), so:so, viec:"Đơn mới, chưa chuẩn bị hàng trên sàn. Không phải đơn tồn: để in sau cùng." };
    if(f.don){
      if(!f.tich) return f.hetHang
        ? { g:"dong", ky:true, san:san("cho", f.don.san), so:so + ", đã ghi Hết hàng " + f.hetHang, viec:"KIỂM KỆ. Có hàng rồi: đóng, tích đi, giao shipper. Chưa có: giữ phiếu ở khay chờ hàng, quá 3 ngày báo quản lý." }
        : { g:"dong", san:san("cho", f.don.san), so:so, viec:"ĐÓNG NGAY, tích đi, giao shipper." };
      if(f.vuaDong) return { g:"dong", san:san("cho", f.don.san), so:so, viec:"Vừa đóng xong trong lượt này. Giao shipper, KHÔNG tích lại." };
      return { g:"trung", san:san("cho", f.don.san), so:so, viec:"TÌM KIỆN CỦA MÃ NÀY. Có kiện: giao shipper, KHÔNG tích lại, phiếu thừa thì xé. Chỉ có phiếu, không có kiện: không tự đóng lại, báo quản lý." };
    }
    if(f.huy){
      if(f.hoan) return { g:"huy", san:san("huy", f.huy.san), so:"Đã quét Tích đơn hoàn", viec:"BÓC, KIỂM, CẤT KỆ. Không giao shipper." };
      return f.tich
        ? { g:"huy", hoan:true, san:san("huy", f.huy.san), so:so, viec:"KHÔNG GIAO. Bóc, kiểm, cất kệ, rồi quét vào Tích đơn hoàn." }
        : { g:"huy", san:san("huy", f.huy.san), so:so, viec:"BỎ PHIẾU. Đã lỡ đóng thì bóc, cất kệ. Không giao shipper." };
    }
    if(f.ve || (f.di && f.di.tt === "returned"))
      return { g:"", san:"Hàng về (trả hàng / giao không thành công)", so:f.hoan ? "Đã quét Tích đơn hoàn" : "Chưa quét Tích đơn hoàn", viec:f.hoan ? "Kiện hoàn, đã nhận rồi. Không phải đơn tồn." : "Kiện hoàn: quét ở tab Tích đơn hoàn. Không phải đơn tồn." };
    if(f.di)
      return { g:"thua", san:san(f.di.tt === "delivered" ? "delivered" : "delivering", f.di.san), so:so,
        viec:"PHIẾU: XÉ. KIỆN ĐÃ ĐÓNG: ĐỂ RIÊNG, báo quản lý xác nhận (nghi đóng 2 kiện cho 1 đơn)." + (f.tich ? "" : " Báo luôn quản lý: đơn đã đi mà Sổ Kho chưa tích.") };
    if(f.bu) return f.tich
      ? { g:f.vuaDong ? "dong" : "trung", san:"Đơn gửi bù (không có trên sàn)", so:so, viec:"GIAO SHIPPER SPX. KHÔNG tích lại." }
      : { g:"dong", san:"Đơn gửi bù (không có trên sàn)", so:so, viec:"ĐÓNG NGAY, tích đi, giao shipper SPX." };
    return { g:"thua", la:true, san:"Không thấy đơn trên sàn (10 ngày gần đây)", so:so, viec:"ĐỂ RIÊNG, chụp ảnh báo quản lý. Phiếu vừa in xong thì chờ 5 đến 10 phút rồi quét lại. Phiếu hoả tốc: quét mã đơn hàng." };
  }
  function nguoi(t){ var a = [t.staff, t.scanned_at ? gio(t.scanned_at) : ""].filter(Boolean).join(", "); return a ? " (" + a + ")" : ""; }
  /* đơn có trong danh sách lúc bắt đầu mà không quét thấy */
  function vang(o){
    var s = SAN[o.san] + ": ";
    if(o.tich) return { g:"tim", san:s + TT.cho[o.san], so:"Đã tích đi" + nguoi(o.tich), viec:"TÌM KHU CHỜ SHIPPER. Không có thì hỏi shipper đơn vướng gì (phiếu nhàu, thiếu QR). Shipper không cầm thì báo quản lý." };
    return { g:"thieu", san:s + TT.cho[o.san], so:"Chưa tích đi" + (o.hetHang ? ", đã ghi Hết hàng " + o.hetHang : ""),
      viec:(o.hetHang ? "KIỂM KỆ, có hàng thì in" : "IN") + " LẠI 1 PHIẾU, đóng, tích đi. Sau này thấy phiếu cũ thì xé." };
  }
  /* việc đã tự xong chưa? trả về câu ghi chú, "" = còn phải làm. Không chắc thì KHÔNG báo xong. */
  function xong(v, d){
    var di = d.di[v.c], con = d.don[v.c];
    if(v.tay) return "Đã xử lý" + nguoi({ staff:v.tay.ai, scanned_at:v.tay.luc });
    if(v.p2) return ""; /* phiếu thứ 2: chỉ bạn kho biết đã xé chưa */
    if(v.hoan) return d.hoan[v.c] ? "Đã quét Tích đơn hoàn" : "";
    if(v.g === "dong" || v.g === "thieu"){
      if(d.tich[v.c]) return "Đã tích đi" + nguoi(d.tich[v.c]);
      if(v.g === "thieu" && d.huy[v.c]) return "Khách đã huỷ, không cần in lại";
    }
    if((v.g === "thieu" || v.g === "tim" || v.g === "trung") && !con && di) return "Hãng đã lấy";
    return "";
  }

  /* ---------- tiện ích ---------- */
  function h(s){ return K.escapeHtml(s == null ? "" : String(s)); }
  function el(id){ return document.getElementById(id); }
  function gio(ts){ var d = new Date(ts), n = K.dateStr(d); return K.fmtTime(ts) + (n === K.todayStr() ? "" : " " + K.fmtDayShort(n)); }
  function mq(o){ return String((o.hoa_toc ? o.ma : o.mvd) || "").trim().toUpperCase(); }
  function trong(codes){ return "in.(" + codes.map(function(c){ return '"' + c + '"'; }).join(",") + ")"; }
  function tra(table, codes, cols){ /* {MÃ: dòng}, 80 mã một lần */
    var jobs = [], u = codes.filter(function(c, i){ return c && codes.indexOf(c) === i; });
    for(var i = 0; i < u.length; i += 80) jobs.push(K.sbGet(table + "?code=" + encodeURIComponent(trong(u.slice(i, i + 80))) + "&select=" + cols));
    return Promise.all(jobs).then(function(rs){ var m = {}; rs.forEach(function(r){ (r || []).forEach(function(x){ m[String(x.code).toUpperCase()] = x; }); }); return m; });
  }
  function maLuot(){ return S ? Object.keys(S.don).concat(Object.keys(S.quet)) : []; }

  /* ---------- đọc số liệu ---------- */
  function dungSan(row){
    var d = { quet:new Date(row.quet_luc), don:{}, huy:{}, maDon:{}, di:{}, gop:{}, coDi:false, tich:{}, hoan:{} };
    (row.don || []).forEach(function(o){ var c = mq(o); if(c){ d.don[c] = o; if(o.xu_ly) (d.gop[c] = d.gop[c] || []).push(o.ma); } if(!o.hoa_toc && o.ma) d.maDon[String(o.ma).toUpperCase()] = o.mvd || ""; if(!o.xu_ly && o.ma) d.don[String(o.ma).toUpperCase()] = o; });
    (row.huy || []).forEach(function(o){ var c = o.mvd ? mq(o) : ""; if(c) d.huy[c] = o; });
    Object.keys(row.da_di || {}).forEach(function(s){ Object.keys(row.da_di[s]).forEach(function(t){ row.da_di[s][t].forEach(function(c){ d.di[c] = { san:s, tt:t }; d.coDi = true; }); }); });
    return d;
  }
  function docSan(){
    return K.sbGet("warehouse_live_orders?id=eq.1&select=quet_luc").then(function(r){
      if(!r || !r.length) throw new Error("Chưa có số liệu đơn trên sàn.");
      if(D && D.quet.getTime() === new Date(r[0].quet_luc).getTime()) return D;
      return K.sbGet("warehouse_live_orders?id=eq.1&select=quet_luc,don,huy,da_di").catch(function(){
        return K.sbGet("warehouse_live_orders?id=eq.1&select=quet_luc,don,huy"); /* chưa chạy 09-don-ton.sql */
      }).then(function(x){ var n = dungSan(x[0]); if(D){ n.tich = D.tich; n.hoan = D.hoan; } return n; });
    });
  }
  function capNhat(){ /* đọc lại sàn + trạng thái tích của mọi mã trong lượt */
    return docSan().then(function(d){
      var ma = maLuot();
      return Promise.all([tra(K.T_OUTBOUND, ma, "code,staff,scanned_at"), tra(K.T_RETURNS, ma, "code,staff,scanned_at")]).then(function(r){
        d.tich = r[0]; d.hoan = r[1]; D = d; canhBao = ""; ve();
      });
    }).catch(function(e){ console.error("đơn tồn", e); canhBao = "Chưa đọc được số liệu mới, kiểm tra mạng."; ve(); throw e; });
  }

  /* ---------- lưu lượt ---------- */
  function luu(){
    if(!S || chiXem) return;
    try { localStorage.setItem(KEY, JSON.stringify(S)); } catch(e){}
    clearTimeout(hen); hen = setTimeout(luuMang, 1200);
  }
  function luuMang(){
    if(!S || chiXem) return;
    var d = dem();
    fetch(K.sbUrl("warehouse_ton_luot?on_conflict=id"), { method:"POST", headers:K.sbHeaders({ Prefer:"resolution=merge-duplicates,return=minimal" }),
      body:JSON.stringify([{ id:S.id, staff:S.staff, bat_dau:S.bat_dau, chot_luc:S.chot_luc, tom_tat:d, data:{ don:S.don, quet:S.quet, tay:S.tay }, updated_at:new Date().toISOString() }]) })
      .then(function(r){ if(!r.ok) throw new Error(r.status); if(luuLoi){ luuLoi = false; ve(); } })
      .catch(function(e){ console.error("không lưu được lượt đơn tồn", e); if(!luuLoi){ luuLoi = true; ve(); } });
  }
  function docLich(){
    K.sbGet("warehouse_ton_luot?select=id,staff,bat_dau,chot_luc,tom_tat&order=bat_dau.desc&limit=14").then(function(r){ lich = r || []; ve(); }).catch(function(){ lich = null; });
  }

  /* ---------- việc trong lượt ---------- */
  /* Quét xong khách mới huỷ: đơn Đóng / Trùng phải nổi lên thành Huỷ, không thì kho vẫn đóng vì đơn Đóng chỉ hiện số lượng */
  function sau(c, q){
    if(q.g === "thua" && /: Đã hủy/.test(q.san)) return Object.assign({}, q, { g:"huy" }); /* lượt lưu trước 28/12/2026 */
    if(chiXem || !D || !D.huy[c] || S.tay[c] || (q.g !== "dong" && q.g !== "trung")) return q;
    if(!D.don[c]) return Object.assign({}, q, { ky:false, hoan:false }, xep({ huy:D.huy[c], tich:D.tich[c], hoan:D.hoan[c] }), { don:D.huy[c].ma });
    return q.g === "dong" && !q.gopHuy && !D.tich[c] ? Object.assign({}, q, gopHuy(q)) : q;
  }
  function gopHuy(q){ return { ky:true, gopHuy:true, san:q.san + ", có đơn gộp ĐÃ HỦY", viec:"KIỂM LẠI HÀNG: kiện gộp có đơn đã huỷ, bỏ phần huỷ ra. Rồi: " + q.viec }; }
  function viec(){
    if(!S) return [];
    var ra = [];
    Object.keys(S.quet).forEach(function(c){
      var q = sau(c, S.quet[c]);
      ra.push({ c:c, k:c, g:q.g, san:q.san, so:q.so, viec:q.viec, hoan:q.hoan, ky:q.ky, don:q.don, luc:q.luc, tay:S.tay[c] });
      /* đơn Đóng không hiện chi tiết nữa, nên phiếu thứ 2 phải thành 1 dòng Trùng riêng, không thì mất dấu */
      if(q.g === "dong" && q.lan > 1) ra.push({ c:c, k:c + "#2", p2:true, g:"trung", san:q.san, so:"quét " + q.lan + " lần trong lượt", don:q.don, luc:q.cuoi || q.luc, tay:S.tay[c + "#2"],
        viec:"XÉ 1 PHIẾU, giữ 1 để đóng, tránh gửi 2 lần. Chỉ quét nhầm 2 lần thì bấm Đã xử lý." });
    });
    if(S.chot_luc) Object.keys(S.don).forEach(function(c){
      if(S.quet[c]) return;
      var v = vang(S.don[c]);
      ra.push({ c:c, k:c, g:v.g, san:v.san, so:v.so, viec:v.viec, hoan:v.hoan, tay:S.tay[c], don:S.don[c].ma });
    });
    ra.forEach(function(v){ v.xong = D ? xong(v, D) : (v.tay ? "Đã xử lý" : ""); });
    return ra;
  }
  function dem(){
    var r = { tong:Object.keys(S.don).length, don:0, thay:0, con:0 };
    NHOM.forEach(function(n){ r[n[0]] = 0; });
    Object.keys(S.don).forEach(function(c){ r.don += S.don[c].n || 1; if(S.quet[c]) r.thay++; });
    viec().forEach(function(v){ if(!v.g) return; r[v.g]++; if(!v.xong) r.con++; });
    return r;
  }
  function batDau(btn){
    if(!K.state.connected){ K.sfxErr(); K.showToast("ton-toast", "err", "Chưa kết nối được dữ liệu, thử lại sau."); return; }
    if(!K.state.staffName){ K.sfxErr(); K.showToast("ton-toast", "err", "Chọn tên người đang trực ở góc trên trước đã."); K.promptPickStaff(); return; }
    if(S && !chiXem && !S.chot_luc && !confirm("Lượt đang làm chưa chốt. Bỏ dở để bắt đầu lượt mới?")) return;
    btn.disabled = true;
    docSan().then(function(d){
      var con = Object.keys(d.don).filter(function(c){ return d.don[c].xu_ly; }); /* chỉ đơn sàn đang chờ lấy hàng; kiện huỷ không vào lượt (23/12/2026) */
      return Promise.all([tra(K.T_OUTBOUND, con, "code,staff,scanned_at"), tra(K.T_RETURNS, con, "code,staff,scanned_at"),
        hetHang(con)]).then(function(r){
        var don = {};
        con.forEach(function(c){ var o = d.don[c]; don[c] = { loai:"con", san:o.san, ma:d.gop[c].join(" + "), n:d.gop[c].length, tich:r[0][c] || null, hetHang:r[2][c] || "" }; });
        d.tich = r[0]; d.hoan = r[1]; D = d; chiXem = false; last = null; canhBao = "";
        S = { id:"ton-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7), staff:K.state.staffName, bat_dau:new Date().toISOString(), chot_luc:null, don:don, quet:{}, tay:{} };
        luu(); ve(); focus();
      });
    }).catch(function(e){ console.error(e); btn.disabled = false; K.sfxErr(); K.showToast("ton-toast", "err", "Chưa bắt đầu được: không đọc được số liệu. Kiểm tra mạng rồi bấm lại."); });
  }
  function hetHang(codes){ /* {mã: "20/12"} ngày ghi Hết hàng đầu tiên */
    if(!codes.length) return Promise.resolve({});
    var jobs = [];
    for(var i = 0; i < codes.length; i += 80) jobs.push(K.sbGet(K.T_UNPACKED + "?code=" + encodeURIComponent(trong(codes.slice(i, i + 80))) + "&select=code,reason,scan_date&order=created_at.asc"));
    return Promise.all(jobs).then(function(rs){ var m = {}; rs.forEach(function(r){ (r || []).forEach(function(x){ var c = String(x.code).toUpperCase(); if(x.reason === "het_hang" && !m[c]) m[c] = K.fmtDayShort(x.scan_date); }); }); return m; });
  }

  /* ---------- quét 1 mã ---------- */
  function quet(raw){
    if(!S || chiXem) return Promise.resolve();
    var n = K.normalizeScanCode(raw), c = n.code;
    if(!c && !n.err) return Promise.resolve();
    if(n.err){ K.sfxErr(); K.showToast("ton-toast", "err", n.err); return Promise.resolve(); }
    if(dangQuet[c]) return Promise.resolve();
    var cu = S.quet[c];
    if(cu && !cu.la){ /* quét lại trong lượt */
      if(Date.now() - new Date(cu.cuoi || cu.luc).getTime() < 3000) return Promise.resolve(); /* máy quét nháy 2 lần */
      cu.lan = (cu.lan || 1) + 1; cu.cuoi = new Date().toISOString();
      delete S.tay[c + "#2"];
      var nay = sau(c, cu), daQuet = "Mã này đã quét lúc " + gio(cu.luc) + " trong lượt";
      last = nay.g === "dong"
        ? { c:c, g:"trung", san:nay.san, so:daQuet, viec:"Trên tay là phiếu thứ 2 của đơn này: XÉ 1 PHIẾU, giữ 1. Chỉ quét nhầm lần nữa thì bỏ qua, làm theo việc cũ: " + nay.viec }
        : { c:c, g:nay.g, san:nay.san, so:daQuet, viec:nay.viec }; /* đơn huỷ / trùng / thừa quét lại: vẫn đúng việc cũ, không bảo "giữ 1 phiếu" */
      K.sfxErr(); luu(); ve(); return Promise.resolve();
    }
    dangQuet[c] = true;
    var e = encodeURIComponent, luot = S;
    return docSan().then(function(d){
      D = d;
      /* phiếu đơn thường mà quét trúng mã đơn hàng: nhắc quét lại, không ghi */
      if(!d.don[c] && !d.huy[c] && d.maDon[c] !== undefined) return { nham:true };
      return Promise.all([
        K.sbGet(K.T_OUTBOUND + "?code=eq." + e(c) + "&select=code,staff,scanned_at&limit=1"),
        K.sbGet(K.T_RETURNS + "?code=eq." + e(c) + "&select=code,staff,scanned_at&limit=1"),
        K.sbGet("platform_returns_feed?or=(return_tracking.eq." + e(c) + ",outbound_tracking.eq." + e(c) + ")&shipment_status=in.(returned,returning)&select=id&limit=1"),
        K.sbGet("warehouse_notices?category=eq.gui_don_bu&order_code=ilike." + e(c) + "&select=id&limit=1"),
        hetHang([c])
      ]).then(function(r){
        var tich = r[0][0] || null, bd = new Date(luot.bat_dau).getTime(), dau = luot.don[c];
        if(tich) d.tich[c] = tich; if(r[1][0]) d.hoan[c] = r[1][0];
        return xep({ don:d.don[c], huy:d.huy[c], di:d.di[c], tich:tich, hoan:r[1][0], ve:r[2][0], bu:r[3][0], hetHang:r[4][c],
          vuaDong:!!(tich && new Date(tich.scanned_at).getTime() >= bd && !(dau && dau.tich)) });
      });
    }).then(function(x){
      delete dangQuet[c];
      if(S !== luot) return;
      var gop = D.gop[c] || [];
      if(gop.length > 1) x.san += " (" + gop.length + " đơn gộp 1 kiện)";
      if(gop.length && D.huy[c]) Object.assign(x, gopHuy(x));
      if(x.nham){ K.sfxErr(); last = null; ve(); K.showToast("ton-toast", "err", "Đây là mã ĐƠN HÀNG. Quét lại mã VẬN ĐƠN trên phiếu."); return; }
      last = { c:c, g:x.g, san:x.san, so:x.so, viec:x.viec, nhe:x.g === "dong" && !x.ky };
      if(x.g){ S.quet[c] = { g:x.g, san:x.san, so:x.so, viec:x.viec, hoan:!!x.hoan, la:!!x.la, ky:!!x.ky, gopHuy:!!x.gopHuy, don:gop.join(" + ") || (D.huy[c] && D.huy[c].ma) || "", luc:new Date().toISOString(), lan:1, ai:K.state.staffName }; delete S.tay[c]; luu(); }
      if(last.nhe) K.sfxOk(); else if(x.g === "trung") K.sfxDup(); else K.sfxErr();
      ve();
    }).catch(function(err){ delete dangQuet[c]; console.error(err); K.sfxErr(); K.showToast("ton-toast", "err", "Mã " + c + " CHƯA được ghi: không đọc được số liệu. Kiểm tra mạng rồi quét lại."); });
  }
  function focus(){ var i = el("ton-code"); if(i && !("ontouchstart" in window)) i.focus(); }

  /* ---------- vẽ ---------- */
  var CSS = ".ton-now{border-radius:12px;padding:14px 16px;margin:0 0 12px;border:2px solid var(--border)}.ton-now .g{font-family:Sora;font-size:22px;font-weight:700}.ton-now .c,.ton-r .c{font-family:'IBM Plex Mono',monospace;font-weight:600;word-break:break-all}" +
    ".ton-now .v{font-size:19px;font-weight:600;line-height:1.4;margin:8px 0 0}.ton-now dl{margin:8px 0 0;display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:14px}.ton-now dt{color:var(--ink-2)}.ton-now dd{margin:0;font-weight:600}" +
    ".ton-thieu{background:var(--good-soft);border-color:var(--good)}.ton-tim,.ton-dong{background:var(--warn-soft);border-color:var(--warn)}.ton-trung,.ton-thua,.ton-huy{background:var(--crit-soft);border-color:var(--crit)}.ton-khac{background:var(--surface-3)}" +
    ".ton-nhe{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;border-radius:10px;padding:9px 12px;margin:0 0 12px;background:var(--good-soft);color:var(--good-ink);font-size:14px;font-weight:600}.ton-nhe .c{font-family:'IBM Plex Mono',monospace;word-break:break-all}" +
    ".ton-dg{display:flex;align-items:center;gap:12px;border:1px solid var(--border-soft);background:var(--surface-2);border-radius:10px;padding:10px 12px;font-size:14px}.ton-dg b{font-family:Sora;font-size:22px}.ton-dg small{color:var(--ink-3);font-size:12.5px}" +
    ".ton-n{border-left:4px solid var(--border);padding-left:12px;margin:16px 0 0}.ton-n.huy,.ton-n.trung,.ton-n.thua{border-color:var(--crit)}.ton-n.thieu,.ton-n.tim{border-color:var(--warn)}.ton-n.dong{border-color:var(--good)}.ton-n .ton-h{margin-top:0}" +
    ".ton-h{display:flex;justify-content:space-between;gap:8px;margin:16px 0 4px;font-size:14px;font-weight:700}.ton-h small{font-weight:500;color:var(--ink-3)}.ton-r{display:grid;grid-template-columns:1fr auto;gap:4px 12px;align-items:center;padding:9px 0;border-top:1px solid var(--border-soft);font-size:13px}.ton-r .c{font-size:17px;cursor:pointer}.ton-r .m{color:var(--ink-3);font-size:12px}.ton-r .v{line-height:1.45}.ton-r.x{opacity:.6}" +
    ".ton-r .ok{color:var(--good-ink);font-weight:700;font-size:12px;text-align:right}.ton-bar{height:8px;border-radius:9px;background:var(--surface-3);overflow:hidden;margin:6px 0 12px}.ton-bar i{display:block;height:100%;background:var(--accent)}.ton-warn{background:var(--crit-soft);color:var(--crit-ink);border-radius:8px;padding:9px 11px;font-size:13px;font-weight:600;margin:0 0 10px}" +
    ".ton-ls{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--border-soft);font-size:13px}@media(max-width:640px){.ton-now .v{font-size:17px}.ton-r .c{font-size:16px}}";
  function khung(){
    root.innerHTML = '<style>' + CSS + '</style><div class="scan-layout"><div class="card"><h2>Xử lý đơn tồn</h2><p class="sub">Quét hết phiếu và kiện còn ở kho, trước khi in đơn mới và trước khi shipper tới.</p>' +
      '<div id="ton-dk"></div><div id="ton-nhap" hidden><label class="field-label" for="ton-code">Mã trên phiếu / kiện</label><input class="order-code" id="ton-code" placeholder="Quét mã vận đơn (hoả tốc: mã đơn hàng)…" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" />' +
      '<button type="button" class="btn ghost block" data-t="cam">📷 Quét bằng camera điện thoại</button></div><div class="toast" id="ton-toast" role="status"></div><div id="ton-chan"></div></div><div class="card" id="ton-kq"></div></div>';
    el("ton-code").addEventListener("keydown", function(e){ if(e.key !== "Enter") return; e.preventDefault(); var v = this.value; this.value = ""; quet(v); });
  }
  function dong(v){
    return '<div class="ton-r' + (v.xong ? " x" : "") + '"><div><div class="c" data-copy="' + h(v.c) + '" title="Bấm để copy">' + h(v.c) + '</div><div class="v">' + h(v.viec) + '</div><div class="m">' + h(v.san) + ' · Sổ Kho: ' + h(v.so) + (v.don && v.don !== v.c ? " · đơn " + h(v.don) : "") + '</div></div>' +
      '<div>' + (v.xong ? '<div class="ok">✓ ' + h(v.xong) + '</div>' : "") + (chiXem ? "" : v.tay ? '<button type="button" class="btn ghost small" data-t="bo" data-c="' + h(v.k) + '">Hoàn tác</button>' : v.xong ? "" : '<button type="button" class="btn small" data-t="xong" data-c="' + h(v.k) + '">Đã xử lý</button>') + '</div></div>';
  }
  /* 1 danh sách việc duy nhất: Đóng = 1 dòng số lượng, các nhóm còn lại = từng mã; việc xong gập xuống cuối */
  function danhSach(vs){
    var chot = !!S.chot_luc, moi = function(x, y){ return x.luc < y.luc ? 1 : -1; };
    var dg = vs.filter(function(v){ return v.g === "dong"; }), dgCon = dg.filter(function(v){ return !v.xong; }).length;
    var ct = vs.filter(function(v){ return v.g && (v.g !== "dong" || v.ky); }), con = ct.filter(function(v){ return !v.xong; }), het = ct.filter(function(v){ return v.xong; });
    var kq = '<div class="ton-h" style="margin-top:0"><span>' + (chot ? "Việc phải làm" : "Đơn cần xử lý") + (con.length ? " (" + con.length + ")" : "") + '</span></div>';
    if(dg.length) kq += '<div class="ton-dg"><b>' + dg.length + '</b><div><strong>Đóng</strong> · ' + (dgCon ? "đóng hàng, tích đi, giao shipper" : "đã tích đi hết") +
      (dgCon ? '<br><small>Còn ' + dgCon + ' mã chưa tích đi' + (chot ? ', xem mã ở ô "Đã xử lý, chưa đóng" đầu trang' : "") + '</small>' : "") + '</div></div>';
    NHOM.forEach(function(n){
      var a = con.filter(function(v){ return v.g === n[0]; }); if(!a.length) return;
      kq += '<div class="ton-n ' + n[0] + '"><div class="ton-h"><span>' + (n[0] === "dong" ? "Kiểm trước khi đóng" : n[1]) + ' (' + a.length + ')</span><small>' + (n[0] === "dong" ? "Hết hàng, hoặc kiện gộp có đơn huỷ" : n[2]) + '</small></div>' + a.sort(moi).map(dong).join("") + '</div>';
    });
    if(!con.length) kq += '<div class="empty-state">' + (chot ? (dgCon ? "Không có đơn huỷ, trùng, thiếu, tìm, thừa nào phải xử lý." : "Xong hết việc của lượt này.") : vs.length ? "Chưa gặp đơn huỷ, trùng nào phải xử lý. Cứ quét tiếp." : "Quét mã đầu tiên để bắt đầu.") + '</div>';
    if(!chot) kq += '<p class="hint">Đơn Thiếu phiếu và đơn phải Tìm: bấm chốt lượt mới biết.</p>';
    if(het.length) kq += '<button type="button" class="btn ghost small" style="margin-top:14px" data-t="mo" aria-expanded="' + moXong + '">' + (moXong ? "Ẩn" : "Xem") + ' ' + het.length + ' việc đã xong</button>' + (moXong ? het.map(function(v){ return dong(Object.assign({}, v, { viec:TEN[v.g] + ": " + v.viec })); }).join("") : "");
    return kq;
  }
  function ve(){
    if(!root || !el("ton-kq")) return;
    var dk = "", kq = "", chan = "", w = "";
    if(canhBao) w += '<div class="ton-warn">' + h(canhBao) + '</div>';
    if(D && Date.now() - D.quet.getTime() > CU_PHUT * 60000) w += '<div class="ton-warn">Số liệu sàn đang cũ (lúc ' + h(gio(D.quet)) + '). Mở sàn kiểm lại trước khi in lại phiếu hoặc bỏ phiếu.</div>';
    if(D && !D.coDi) w += '<div class="ton-warn">Chưa có danh sách đơn hãng đã lấy: đơn đã đi sẽ hiện là "Không thấy trên sàn".</div>';
    if(luuLoi && S && !chiXem) w += '<div class="ton-warn">Lượt này mới lưu trên máy này, chưa lưu lên sổ chung.</div>';
    el("ton-nhap").hidden = !S || chiXem;
    if(!S){
      dk = '<button type="button" class="btn" data-t="bat">Bắt đầu lượt</button>';
      kq = '<div class="empty-state"><b>Chưa có lượt nào đang làm</b>Bấm "Bắt đầu lượt" rồi quét từng phiếu, từng kiện còn ở kho.</div>';
    } else {
      var d = dem(), vs = viec();
      dk = '<div style="font-size:13px"><b>' + h(S.staff) + '</b> · bắt đầu ' + h(gio(S.bat_dau)) + (S.chot_luc ? " · chốt " + h(gio(S.chot_luc)) : "") + '</div><div style="font-size:14px;margin-top:6px">Đã thấy <b>' + d.thay + ' / ' + d.tong + '</b> mã tồn' + (d.don > d.tong ? ' (' + d.don + ' đơn, có đơn gộp chung kiện)' : '') + '</div><div class="ton-bar"><i style="width:' + (d.tong ? Math.round(d.thay / d.tong * 100) : 100) + '%"></i></div>';
      chan = chiXem ? '<button type="button" class="btn ghost block" data-t="ve">Quay lại</button>'
        : S.chot_luc ? '<p class="hint">Tìm thấy phiếu hoặc kiện thì cứ quét tiếp, đơn tự rời nhóm Thiếu / Tìm.</p><button type="button" class="btn ghost block" data-t="bat">Bắt đầu lượt mới</button>'
        : '<button type="button" class="btn" data-t="chot">Đã quét hết, chốt lượt</button><button type="button" class="btn ghost block" data-t="bat" style="margin-top:8px">Bỏ lượt này, bắt đầu lại</button>'; /* 23/12/2026: lượt dở lấy danh sách cũ thì bắt đầu lại được, không phải chốt khống */
      if(last && last.nhe) kq += '<div class="ton-nhe" role="status"><span>✓ Đóng</span><span class="c">' + h(last.c) + '</span><small>' + h(last.viec) + '</small></div>';
      else if(last) kq += '<div class="ton-now ' + (last.g ? "ton-" + last.g : "ton-khac") + '" role="status"><div class="g">' + (last.g ? TO[last.g] : "Không phải đơn tồn") + '</div><div class="c">' + h(last.c) + '</div><p class="v">' + h(last.viec) + '</p><dl><dt>Trên sàn</dt><dd>' + h(last.san) + '</dd><dt>Sổ Kho</dt><dd>' + h(last.so) + '</dd></dl></div>';
      kq += danhSach(vs);
    }
    if(!chiXem && lich && lich.length && (!S || S.chot_luc)) kq += '<div class="ton-h"><span>Các lượt gần đây</span></div>' + lich.map(function(l){ var t = l.tom_tat || {};
      return '<div class="ton-ls"><div><b>' + h(l.staff) + '</b> · ' + h(gio(l.bat_dau)) + (l.chot_luc ? "" : " · chưa chốt") + '<div style="color:var(--ink-3);font-size:12px">' + NHOM.filter(function(n){ return n[0] === "dong" || t[n[0]]; }).map(function(n){ return n[1] + " " + (t[n[0]] || 0); }).join(" · ") + ' · còn ' + (t.con || 0) + ' việc</div></div><button type="button" class="btn ghost small" data-t="xem" data-c="' + h(l.id) + '">Xem</button></div>'; }).join("");
    el("ton-dk").innerHTML = w + dk; el("ton-chan").innerHTML = chan; el("ton-kq").innerHTML = kq;
  }
  function bam(e){
    var cp = e.target.closest("[data-copy]"), b = e.target.closest("[data-t]");
    if(!b){ if(cp && navigator.clipboard) navigator.clipboard.writeText(cp.getAttribute("data-copy")).then(function(){ K.showToast("ton-toast", "ok", "Đã copy " + cp.getAttribute("data-copy")); }, function(){}); return; }
    var t = b.getAttribute("data-t"), c = b.getAttribute("data-c");
    if(t === "bat") batDau(b);
    if(t === "cam") K.openScanner(quet, "ton-toast");
    if(t === "xong"){ S.tay[c] = { ai:K.state.staffName || "", luc:new Date().toISOString() }; luu(); ve(); }
    if(t === "bo"){ delete S.tay[c]; luu(); ve(); }
    if(t === "mo"){ moXong = !moXong; ve(); }
    if(t === "chot"){
      if(!Object.keys(S.quet).length && Object.keys(S.don).length && !confirm("Chưa quét mã nào. Chốt thì tất cả đơn sẽ thành Thiếu hoặc Tìm. Vẫn chốt?")) return;
      b.disabled = true;
      capNhat().then(function(){ S.chot_luc = new Date().toISOString(); last = null; luu(); ve(); setTimeout(docLich, 2500); }, function(){ K.sfxErr(); K.showToast("ton-toast", "err", "Chưa chốt được: không đọc được số liệu mới. Kiểm tra mạng rồi bấm lại."); });
    }
    if(t === "xem") K.sbGet("warehouse_ton_luot?id=eq." + encodeURIComponent(c) + "&select=*").then(function(r){
      var x = r[0]; if(!x) return;
      chiXem = !(S && S.id === x.id); last = null;
      if(chiXem) S = { id:x.id, staff:x.staff, bat_dau:x.bat_dau, chot_luc:x.chot_luc, don:x.data.don || {}, quet:x.data.quet || {}, tay:x.data.tay || {} };
      ve(); capNhat().catch(function(){});
    }).catch(function(){ K.showToast("ton-toast", "err", "Chưa mở được lượt này, thử lại."); });
    if(t === "ve"){ chiXem = false; last = null; docMay(); ve(); capNhat().catch(function(){}); }
  }
  function docMay(){ /* lượt đang làm trên máy này; quá 24 giờ thì thôi */
    S = null;
    try { var x = JSON.parse(localStorage.getItem(KEY) || "null"); if(x && x.id && Date.now() - new Date(x.bat_dau).getTime() < 86400000) S = x; } catch(e){}
  }

  return {
    init:function(k){ K = k; root = el("ton-box"); if(!root) return; khung(); root.addEventListener("click", bam); docMay(); ve(); },
    open:function(){ if(!root) return; ve(); capNhat().catch(function(){}); docLich(); focus(); },
    /* giảm tải 23/12/2026: bỏ đồng hồ 30 giây; index.html gọi nhip() khi sàn / tích đi / tích hoàn có số mới */
    nhip:function(){ if(root && K.state.tab === "ton") capNhat().catch(function(){}); },
    _thu:{ xep:xep, vang:vang, xong:xong, quet:quet, luot:function(){ return S; }, so:function(){ return D; } }
  };
})();
