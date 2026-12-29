/* ================= 8. NHẬP HÀNG THEO TỪNG BAO =================
   BẢN CÓ NHẬP TRƯỚC (chủ shop chốt 23/12/2026, thay cho bản rút gọn tối 22/12 "kho tự ghi bao"; chủ shop cần quản số tổng từng bao):
   1) Chủ shop / Ngọc bấm "Nhập bao về": ngày về, bao số mấy, số lượng tổng → bao nằm ở mục "Chờ kiểm".
   2) Kho chọn đúng bao theo ngày rồi đếm từng mã/size. Tổng đếm phải khớp số nhập; lệch thì báo đỏ + hỏi lại, lệch thật vẫn lưu và bao mang cảnh báo.
      Bao chưa ai nhập trước: kho bấm "Kiểm bao chưa có trong danh sách", tự ghi số bao + số trên bao.
   3) Chủ shop / Ngọc tự gõ lên Sapo bằng tay, gõ xong bấm "Đã nhập Sapo".
   4) THÊM 23/12/2026 (chủ shop kể quy trình thật): nhập Sapo xong chủ shop nhắn Zalo cho nhà cung cấp "hôm nay kiểm bao nhiêu" + "tổng chưa thanh toán"
      (= tổng đơn nhập Đang giao dịch trên Sapo) để hai bên chốt số, tới kỳ trả tiền theo đúng số tổng đó. Nên: người nhập trước chọn nhà cung cấp;
      nút "Tin nhắn gửi nhà cung cấp" soạn sẵn tin (KHÔNG có mã SKU) gồm số đã kiểm của ngày, tổng chưa kiểm, tổng chưa thanh toán.
      Số Sapo do máy PC đọc rồi ghi vào Supabase (tools/sync_nhap_hang_sapo.py), màn hình chỉ hiện lại.
   5) THÊM 30/12/2026 (chủ shop chốt luồng): kho kiểm xong bao là gửi luôn cho quản lý → Ngọc xem giá + tổng tiền, bấm Duyệt bằng mã PIN riêng
      → máy chủ tự tạo đơn nhập + nhập kho trên Sapo (Edge Function nhap-sapo, 13-duyet-sapo.sql) → Ngọc bấm Cập nhật để lấy tổng chưa thanh toán rồi chép tin nhắn.
      Cả phần này chỉ bật khi nh_doc trả tu_dong = true; tắt thì tab chạy y như cũ (gõ tay lên Sapo).
   Luật kiểm số ở Supabase (08-nhap-hang.sql); file này chỉ là màn hình.
   Điện thoại là chính. index.html gọi NhapHang.init(K) một lần và NhapHang.open() mỗi khi bấm tab 8. */
window.NhapHang = (function(){
  "use strict";
  var K, box, badge, data = { bao:[], ncc:[] }, loadErr = null, loaded = false;
  var view = "ds", ed = null, daGo = {}, cat = null, catErr = false, openIds = {}, pin = null;
  var CAT_URL = "https://raw.githubusercontent.com/nguyentheminh0610-ai/so-van-hanh-pwa/main/sku-catalog.json";
  var SIZES = ["S","M","L","XL","XXL","XXXL"], NHAP = "nh_dem:";

  function h(s){ return K.escapeHtml(s); }
  function so(n){ return Number(n || 0).toLocaleString("vi-VN"); }
  function el(id){ return document.getElementById(id); }
  function nguyen(v){ v = String(v == null ? "" : v).trim(); return /^\d{1,6}$/.test(v) ? parseInt(v, 10) : NaN; }
  function luc(ts){ return ts ? K.fmtTime(ts) + " " + K.fmtDayShort(K.dateStr(new Date(ts))) : ""; }
  function tenBao(b){ return "Bao " + b.so_bao + " · " + K.fmtDate(b.ngay_ve); }
  function toast(cls, msg){ K.showToast("nh-toast", cls, msg); }
  function bao(id){ return data.bao.filter(function(b){ return String(b.id) === String(id); })[0]; }

  function rpc(fn, args){
    return fetch(K.sbUrl("rpc/" + fn), { method:"POST", headers:K.sbHeaders(), body:JSON.stringify(args || {}) }).then(function(r){
      if(!r.ok) return r.text().then(function(t){
        var j = null; try{ j = JSON.parse(t); }catch(e){}
        if(j && j.code === "P0001") throw new Error(j.message);   /* câu báo của khoá nh__chan_sua */
        throw new Error(r.status === 404 ? "Chưa chạy file 08-nhap-hang.sql trên Supabase." : "Máy chủ báo lỗi " + r.status + ".");
      });
      return r.json();
    });
  }
  /* máy chủ gọi Sapo (Edge Function). Mất mạng giữa chừng thì KHÔNG biết đã xong chưa: báo rõ + đọc lại danh sách */
  function mayChu(args){
    return fetch(K.sbUrl("").replace("/rest/v1/", "/functions/v1/") + "nhap-sapo", { method:"POST", headers:K.sbHeaders(), body:JSON.stringify(args) }).then(function(r){
      if(!r.ok) return { loi:"Máy chủ báo lỗi " + r.status + "." }; return r.json();
    }, function(){ return { loi:"Mất mạng.", mang:true }; });
  }
  /* người duyệt KHÔNG lấy theo "Đang trực" (quản lý hay duyệt trên máy kho, đổi người trực là sai chấm công). PIN nhớ 10 phút, chỉ trong bộ nhớ trang */
  function conPin(ten){ return pin && pin.ten === ten && Date.now() < pin.den ? pin.so : ""; }
  function nguoiDuyet(){ var l = data.nguoi_duyet || [], v = (pin && pin.ten) || localStorage.getItem("nh_duyet"); return l.indexOf(v) >= 0 ? v : l[0] || ""; }
  function oPin(id){ var v = nguoiDuyet(); return '<div class="nh-form" id="' + id + '"><label>Người duyệt<select data-ten>' + (data.nguoi_duyet || []).map(function(n){ return '<option' + (n === v ? " selected" : "") + '>' + h(n) + '</option>'; }).join("") + '</select></label><label>Mã PIN<input data-pin type="password" inputmode="numeric" maxlength="8" autocomplete="new-password"></label></div>'; }
  function khoaSapo(b){ return !!b.sapo_id || b.sapo_buoc === "dang_day" || b.sapo_buoc === "khong_ro"; }
  /* mọi thao tác ghi: khoá nút, báo lỗi rõ, xong thì đọc lại từ máy chủ */
  function lam(btn, fn, args, okMsg){
    if(btn) btn.disabled = true;
    return rpc(fn, args).then(function(r){
      if(btn) btn.disabled = false;
      if(r.loi){ toast("err", r.loi); return r; }
      if(okMsg) toast("ok", okMsg);
      return r;
    }, function(e){
      if(btn) btn.disabled = false;
      var m = /Failed to fetch|NetworkError|Load failed/.test(e.message) ? "Mất mạng, chưa chắc đã lưu. Tải lại danh sách để kiểm tra." : e.message;
      toast("err", m); return { loi:m, mang:true };
    });
  }

  /* ---------- danh mục mã (Sapo) ---------- */
  function goc(sku, size){ return size && sku.slice(-size.length - 1) === "-" + size ? sku.slice(0, -size.length - 1) : sku; }
  function dungCat(j){
    var m = {}, ds = [];
    Object.keys(j.variants).forEach(function(sku){
      var v = j.variants[sku]; if(v.type === "combo" || v.retired) return;
      var g = goc(sku, v.size), key = g + "|" + v.name;
      if(!m[key]){ m[key] = { key:key, goc:g, ten:v.name, ma:[] }; ds.push(m[key]); }
      m[key].ma.push({ sku:sku, size:v.size || "" });
    });
    ds.forEach(function(x){ x.ma.sort(function(a, b){
      var i = SIZES.indexOf(a.size), k = SIZES.indexOf(b.size); return i >= 0 && k >= 0 ? i - k : a.size.localeCompare(b.size); }); });
    cat = { ds:ds, m:m };
  }
  function taiCat(){
    if(cat) return Promise.resolve();
    return fetch(CAT_URL).then(function(r){ if(!r.ok) throw 0; return r.json(); }).then(function(j){
      dungCat(j); try{ localStorage.setItem("nh_cat", JSON.stringify(j)); }catch(e){}
    }).catch(function(){
      try{ var j = JSON.parse(localStorage.getItem("nh_cat")); if(j) dungCat(j); }catch(e){}
      catErr = !cat;
    });
  }
  function mauCuaSku(sku){ for(var i = 0; i < cat.ds.length; i++) if(cat.ds[i].ma.some(function(x){ return x.sku === sku; })) return cat.ds[i]; return null; }
  /* mẫu hay nhập (đếm trong các bao gần đây) lên đầu, rồi tới quần lông, thun, còn lại */
  function goiY(q){
    var dem = {};
    data.bao.forEach(function(b){ var t = {}; b.dong.forEach(function(d){ var g = goc(d.sku, d.size); if(!t[g]){ t[g] = 1; dem[g] = (dem[g] || 0) + 1; } }); });
    function hang(x){ return /^CL\d/.test(x.goc) ? 1 : /^(CT\d|PJ|QS)/.test(x.goc) ? 2 : 3; }
    function kd(s){ return s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d"); }
    var tu = kd(q || "").split(/\s+/).filter(Boolean);
    return cat.ds.filter(function(x){
      if(ed.mau.indexOf(x.key) >= 0) return false;
      var s = kd(x.ten + " " + x.goc); return tu.every(function(t){ return s.indexOf(t) >= 0; });
    }).sort(function(a, b){ return (dem[b.goc] || 0) - (dem[a.goc] || 0) || hang(a) - hang(b); }).slice(0, 14);
  }

  /* ---------- danh sách ---------- */
  function tai(){
    return rpc("nh_doc", {}).then(function(r){ data = r; data.ncc = data.ncc || []; loaded = true; loadErr = null; el("nhap-tab").style.display = ""; /* tab ẩn sẵn, chỉ hiện khi đã chạy 08-nhap-hang.sql */ }, function(e){ loadErr = e.message; }).then(function(){
      var n = data.bao.filter(function(b){ return b.trang_thai !== "da_sapo"; }).length;
      badge.hidden = !n; badge.textContent = n;
      if(view === "ds") ve();
    });
  }
  function bangDong(b, tick){
    var g = {}, ds = [];
    b.dong.forEach(function(d){ var k = goc(d.sku, d.size); if(!g[k]){ g[k] = { ten:d.ten, goc:k, sz:[], t:0 }; ds.push(g[k]); } g[k].sz.push(d); g[k].t += d.sl; });
    /* trình bày như ghi chú của shop (tên mẫu, mỗi size 1 dòng) + mã SKU đúng như phiếu nhập Sapo (chủ shop chốt 22/12/2026).
       tick = bao đang chờ nhập Sapo: chạm 1 dòng để đánh dấu đã gõ vào Sapo, khỏi sót/gõ lặp */
    return '<div class="nh-dong">' + ds.map(function(x){
      return '<div class="nh-mau"><div class="nh-mt"><b>' + h(x.ten) + '</b><b>' + so(x.t) + '</b></div>' +
        x.sz.map(function(d){ var k = b.id + "|" + d.sku; return '<' + (tick ? 'button type="button" data-tick="' + h(k) + '" aria-pressed="' + !!daGo[k] + '"' : "div") + ' class="nh-ln">' +
          '<span class="nh-s1">' + szTen(d.size) + '</span><span class="mono">' + h(d.sku) + '</span><b>' + so(d.sl) + '</b></' + (tick ? "button" : "div") + '>'; }).join("") + '</div>'; }).join("") + '</div>' +
      (tick ? '<p class="nh-vet">Chạm vào từng dòng khi đã gõ xong dòng đó vào Sapo.</p>' : "");
  }
  function szTen(s){ return h(s || "SL") + (s === "XXL" ? ' <small>2XL</small>' : s === "XXXL" ? ' <small>3XL</small>' : ""); }
  /* tin nhắn Zalo gửi nhà cung cấp sau khi nhập Sapo (chủ shop chốt 23/12/2026): KHÔNG có mã SKU; có số đã kiểm của ngày, tổng chưa kiểm, tổng chưa thanh toán (Sapo) */
  function szTin(s){ return s === "XXXL" ? "3XL" : s === "XXL" ? "2XL" : (s || "SL"); }
  function cuaNcc(ncc){ return data.bao.filter(function(b){ return String(b.ncc_id || "") === String(ncc || ""); }); }
  function tong(l, f){ return l.reduce(function(a, b){ return a + (b[f] || 0); }, 0); }
  function tinNhan(ncc, ngay){
    var l = cuaNcc(ncc), k = l.filter(function(b){ return b.ngay_ve === ngay && b.trang_thai !== "cho_kiem"; }), c = l.filter(function(b){ return b.trang_thai === "cho_kiem"; });
    var s = data.ncc.filter(function(n){ return String(n.ncc_id) === String(ncc); })[0], d = K.fmtDate(ngay), o = [];
    if(!k.length) o.push("Hàng ngày " + d + ": chưa kiểm bao nào.");
    else {
      o.push("Hàng ngày " + d + ": đã kiểm " + k.length + " bao, tổng " + so(tong(k, "sl_kiem")) + " sp.");
      k.forEach(function(b){
        var g = {}, ds = [], cl = b.sl_bao ? b.sl_bao - b.sl_kiem : 0;
        b.dong.forEach(function(x){ var q = goc(x.sku, x.size); if(!g[q]){ g[q] = { ten:x.ten, sz:[] }; ds.push(g[q]); } g[q].sz.push(szTin(x.size) + " " + x.sl); });
        o.push(""); o.push("Bao " + b.so_bao + ": " + so(b.sl_kiem) + (cl ? " (số báo " + so(b.sl_bao) + ", " + (cl > 0 ? "thiếu " : "thừa ") + so(Math.abs(cl)) + ")" : ""));
        ds.forEach(function(x){ o.push(x.ten + ": " + x.sz.join(", ")); });
      });
      o.push("");
    }
    o.push(c.length ? "Chưa kiểm: " + c.length + " bao, " + so(tong(c, "sl_bao")) + " sp." : "Chưa kiểm: không còn bao nào.");
    if(s) o.push("Tổng chưa thanh toán: " + so(s.sl) + " sp.");
    return o.join("\n");
  }
  function nut(viec, id, chu, cls){ return '<button type="button" class="btn ' + (cls || "small") + '" data-viec="' + viec + '" data-id="' + id + '">' + chu + '</button>'; }
  function lech(b){
    if(!b.sl_bao) return "";
    var cl = b.sl_bao - b.sl_kiem;
    return cl ? '<p class="nh-canh">Lệch: ' + (b.nguoi_nhap ? "số nhập " : "bao ghi ") + so(b.sl_bao) + ', kho đếm ' + so(b.sl_kiem) + ' (' + (cl > 0 ? "thiếu " : "thừa ") + so(Math.abs(cl)) + ')</p>' : '<p class="nh-khop">Khớp ' + (b.nguoi_nhap ? "số nhập: " : "số ghi trên bao: ") + so(b.sl_bao) + '</p>';
  }
  function tinhTrang(b){
    if(b.sapo_buoc === "dang_day" && Date.now() - Date.parse(b.day_luc) < 90000) return '<p class="nh-canh nh-luu">Đang tạo đơn trên Sapo…</p>';
    if(b.sapo_buoc === "dang_day") return '<p class="nh-canh">Lần đẩy trước bị ngắt giữa chừng. Bấm Duyệt lại, máy tự làm tiếp, không nhập trùng.</p>';
    if(b.sapo_buoc && b.sapo_loi && (khoaSapo(b) || Date.parse(b.day_luc) >= Date.parse(b.sua_luc))) return '<p class="nh-canh">' + h(b.sapo_loi) + '</p>';
    return "";
  }
  function nutSapo(b){
    if(!data.tu_dong) return '<div class="nh-row">' + nut("sapo", b.id, "Đã nhập Sapo") + nut("sua", b.id, "Sửa", "ghost") + nut("xoa", b.id, "Xoá", "ghost nh-xoa") + '</div>';
    var ban = b.sapo_buoc === "dang_day" && Date.now() - Date.parse(b.day_luc) < 90000;
    return (ban ? "" : '<div class="nh-row">' + nut("duyet", b.id, b.sapo_buoc ? "Duyệt lại" : "Duyệt, đẩy lên Sapo") + (khoaSapo(b) ? "" : nut("sua", b.id, "Sửa", "ghost") + nut("xoa", b.id, "Xoá", "ghost nh-xoa")) + '</div>') +
      (khoaSapo(b) ? "" : '<button type="button" class="nh-link nh-tay" data-viec="tay" data-id="' + b.id + '">Đã tự gõ tay trên Sapo</button>');
  }
  function theSapo(b){
    return '<div class="nh-bao"><div class="nh-top"><b class="nh-ten">' + h(tenBao(b)) + '</b><b class="nh-so">' + so(b.sl_kiem) + ' sp</b></div><p class="nh-vet">Kiểm: ' + h(b.nguoi_kiem) + ' ' + luc(b.kiem_luc) + (b.nguoi_nhap ? ' · Nhập: ' + h(b.nguoi_nhap) : "") + '</p>' +
      (b.ncc_ten ? '<p class="nh-vet">' + h(b.ncc_ten) + '</p>' : data.ncc.length ? '<p class="nh-vet">Chưa chọn nhà cung cấp. <button type="button" class="nh-link" data-viec="ncc" data-id="' + b.id + '">Chọn</button></p>' : "") + lech(b) + tinhTrang(b) + bangDong(b, !data.tu_dong) + nutSapo(b) + '</div>';
  }
  function dongXong(b){
    var mo = openIds[b.id], cl = b.sl_bao && b.sl_bao !== b.sl_kiem;
    return '<tr><td><button type="button" class="nh-link" data-viec="xem" data-id="' + b.id + '" aria-expanded="' + !!mo + '">' + h(tenBao(b)) + '</button></td><td class="tabular">' + so(b.sl_kiem) +
      (cl ? ' <span class="nh-mo">(bao ghi ' + so(b.sl_bao) + ')</span>' : "") + '</td><td>' + h(b.nguoi_kiem) + '</td><td>' + (b.sapo_ma ? '<b>' + h(b.sapo_ma) + '</b> ' : "") + h(b.sapo_nguoi) + " " + luc(b.sapo_luc) + '</td></tr>' +
      (mo ? '<tr><td colspan="4">' + lech(b) + bangDong(b) + '<div class="nh-row">' + nut("bosapo", b.id, b.sapo_ma ? "Đơn này đã huỷ trên Sapo, duyệt lại" : "Bỏ đánh dấu đã nhập Sapo", "ghost") + '</div></td></tr>' : "");
  }
  function nhap(key){ try{ var l = JSON.parse(localStorage.getItem(NHAP + key)); return l && l.mau && l.mau.length ? l : null; }catch(e){ return null; } }
  /* số bao tính riêng theo ngày + nhà cung cấp; không đưa ncc = xét mọi bao của ngày đó */
  function keTiep(ngay, ncc){ return data.bao.reduce(function(m, b){ return b.ngay_ve === ngay && (ncc === undefined || String(b.ncc_id || "") === String(ncc || "")) && b.so_bao > m ? b.so_bao : m; }, 0) + 1; }
  function chonNcc(id, chon, moi){ return '<select id="' + id + '">' + data.ncc.map(function(n){ return '<option value="' + n.ncc_id + '"' + (String(n.ncc_id) === String(chon) ? " selected" : "") + '>' + h(n.ten) + '</option>'; }).join("") + (moi ? '<option value="">Mới, chưa có ở đây</option>' : "") + '</select>'; }
  function nccNho(){ var v = localStorage.getItem("nh_ncc"); return data.ncc.some(function(n){ return String(n.ncc_id) === v; }) ? v : data.ncc.length ? String(data.ncc[0].ncc_id) : ""; }
  /* bao đã nhập trước, chờ kho kiểm: gom theo ngày về, chạm vào bao để kiểm */
  function choKiem(l){
    var ng = [], m = {};
    l.forEach(function(b){ var k = b.ngay_ve + "|" + (b.ncc_id || ""); if(!m[k]){ m[k] = []; ng.push(k); } m[k].push(b); });
    return ng.map(function(d){ var x = m[d];
      return '<p class="nh-ngay">' + h(K.fmtDate(x[0].ngay_ve)) + (x[0].ncc_ten ? " · " + h(x[0].ncc_ten) : "") + ' <span class="nh-mo">' + x.length + ' bao · ' + so(x.reduce(function(a, b){ return a + b.sl_bao; }, 0)) + ' sp</span></p>' +
        x.map(function(b){ return '<div class="nh-cho"><button type="button" class="nh-chon" data-viec="kiem" data-id="' + b.id + '"><b>Bao ' + b.so_bao + '</b><span>' + so(b.sl_bao) + ' sp · ' + (nhap(String(b.id)) ? "đếm tiếp" : "kiểm") + ' →</span></button>' +
          '<button type="button" class="nh-link" data-viec="suanhap" data-id="' + b.id + '">Sửa</button></div>'; }).join(""); }).join("");
  }
  function ve(){
    if(!loaded){ box.innerHTML = '<div class="card"><p class="sub">' + (loadErr ? h(loadErr) : "Đang tải…") + '</p></div>'; return; }
    var choK = data.bao.filter(function(b){ return b.trang_thai === "cho_kiem"; }), cho = data.bao.filter(function(b){ return b.trang_thai === "da_kiem"; }), xong = data.bao.filter(function(b){ return b.trang_thai === "da_sapo"; }).reverse();
    function sp(l){ return so(l.reduce(function(a, b){ return a + b.sl_kiem; }, 0)); }
    box.innerHTML = '<div class="card"><div class="nh-tong"><div><span class="nh-mo">Chờ kiểm</span><strong>' + choK.length + ' bao · ' + so(choK.reduce(function(a, b){ return a + b.sl_bao; }, 0)) + ' sp</strong></div>' +
        '<div><span class="nh-mo">' + (data.tu_dong ? "Chờ duyệt" : "Chưa nhập Sapo") + '</span><strong>' + cho.length + ' bao · ' + sp(cho) + ' sp</strong></div></div>' +
      '<div class="nh-row">' + nut("nhap", "", "Nhập bao về") + nut("tin", "", "Tin nhắn gửi nhà cung cấp", "ghost") + '</div>' +
      (loadErr ? '<p class="nh-canh">Không tải được số mới: ' + h(loadErr) + '</p>' : "") + '</div>' +
      '<h3 class="nh-h">Chờ kiểm <span class="nh-mo">' + choK.length + '</span></h3>' + (choK.length ? '<p class="nh-vet">Kho chạm vào đúng bao để kiểm.</p>' + choKiem(choK) : '<p class="nh-vet">Chưa có bao nào chờ kiểm. Bấm Nhập bao về để ghi ngày, bao số mấy và số lượng.</p>') +
      '<div class="nh-row">' + nut("moi", "", nhap("moi") ? "Đếm tiếp bao chưa có trong danh sách" : "Kiểm bao chưa có trong danh sách", "ghost") + '</div>' +
      '<h3 class="nh-h">' + (data.tu_dong ? "Chờ quản lý duyệt" : "Chưa nhập Sapo") + ' <span class="nh-mo">' + cho.length + '</span></h3>' + (cho.length ? '<div class="nh-luoi">' + cho.map(theSapo).join("") + '</div>' : '<p class="nh-vet">Chưa có bao nào. Kho kiểm xong bao nào thì bao đó hiện ở đây.</p>') +
      (xong.length ? '<h3 class="nh-h">Đã nhập Sapo</h3><div class="twrap nh-bang"><table><thead><tr><th>Bao</th><th>Số lượng</th><th>Người kiểm</th><th>Nhập Sapo</th></tr></thead><tbody>' + xong.map(dongXong).join("") + '</tbody></table></div>' : "");
  }

  /* ---------- hộp nhập nhỏ dùng chung ---------- */
  function hop(tieude, than, chuNut, xong){
    var d = document.createElement("dialog"); d.className = "nh-dlg";
    d.innerHTML = '<form><h2>' + tieude + '</h2>' + than + '<p class="nh-err" role="alert"></p><div class="nh-row"><button class="btn small" type="submit">' + chuNut + '</button><button class="btn ghost" type="button" data-x>Thôi</button></div></form>';
    document.body.appendChild(d);
    d.querySelector("[data-x]").onclick = function(){ d.close(); };
    d.addEventListener("close", function(){ d.remove(); });
    d.querySelector("form").onsubmit = function(e){
      e.preventDefault(); var s = d.querySelector("[type=submit]"), er = d.querySelector(".nh-err");
      var p = xong(d, function(m){ er.textContent = m; }); if(!p) return;
      s.disabled = true; p.then(function(r){ s.disabled = false; if(r && r.loi){ if(r.loi !== "thôi") er.textContent = r.loi; } else d.close(); });
    };
    d.showModal(); return d;
  }

  /* ---------- nhập trước: 1 ngày về + nhiều bao (bao số, số lượng) ---------- */
  function moNhap(){
    var st = K.state.staffName, hn = K.todayStr();
    if(!st){ toast("err", "Chọn người trực ở đầu trang trước."); return; }
    var d = hop("Nhập bao về", '<p class="sub">Người nhập: ' + h(st) + '. Ghi bao số mấy và tổng số lượng của từng bao.</p><div class="nh-form">' + (data.ncc.length ? '<label>Nhà cung cấp' + chonNcc("nh-n-ncc", nccNho(), true) + '</label>' : "") + '<label>Ngày về<input id="nh-n-ngay" type="date" max="' + hn + '" value="' + hn + '"></label></div><div id="nh-n-ds"></div><button type="button" class="nh-link" id="nh-n-them">+ Thêm bao</button>', "Lưu", function(d, loi){
      var ngay = d.querySelector("#nh-n-ngay").value, l = [], sai = false;
      d.querySelectorAll(".nh-n-r").forEach(function(r){ var a = r.querySelector("[data-so]").value.trim(), c = r.querySelector("[data-sl]").value.trim(); if(!c) return;
        a = nguyen(a); c = nguyen(c); if(!(a > 0) || !(c > 0)) sai = true; l.push({ so:a, sl:c }); });
      if(!ngay){ loi("Chọn ngày về."); return; }
      if(sai){ loi("Số bao và số lượng phải là số lớn hơn 0."); return; }
      if(!l.length){ loi("Chưa điền số lượng bao nào."); return; }
      return lam(null, "nh_nhap", { p_staff:st, p_ngay:ngay, p_bao:l, p_ncc_id:ncc() ? Number(ncc()) : null }).then(function(r){ if(!r.loi){ toast("ok", "Đã nhập " + l.length + " bao ngày " + K.fmtDate(ngay) + "."); tai(); } return r; });
    });
    var ds = d.querySelector("#nh-n-ds"), oNcc = d.querySelector("#nh-n-ncc");
    function ncc(){ return oNcc ? oNcc.value : ""; }
    function danhSo(){ var n = keTiep(d.querySelector("#nh-n-ngay").value, ncc()); ds.querySelectorAll("[data-so]").forEach(function(e, i){ e.value = n + i; }); }
    if(oNcc) oNcc.onchange = function(){ if(this.value) localStorage.setItem("nh_ncc", this.value); danhSo(); };
    function them(){
      var o = ds.querySelectorAll("[data-so]"), n = o.length ? (nguyen(o[o.length - 1].value) || 0) + 1 : keTiep(d.querySelector("#nh-n-ngay").value, ncc());
      var r = document.createElement("div"); r.className = "nh-gd nh-n-r";
      r.innerHTML = '<label>Bao số<input data-so inputmode="numeric" autocomplete="off" value="' + n + '"></label><label>Số lượng<input data-sl inputmode="numeric" enterkeyhint="next" autocomplete="off" placeholder="vd: 240"></label>';
      ds.appendChild(r); r.querySelector("[data-sl]").focus();
    }
    d.querySelector("#nh-n-them").onclick = them;
    d.querySelector("#nh-n-ngay").onchange = danhSo;
    /* Enter / "Tiếp" ở ô số lượng: sang bao kế, khỏi phải bấm Thêm bao */
    ds.addEventListener("keydown", function(e){ if(e.key !== "Enter") return; e.preventDefault(); if(!("sl" in e.target.dataset)){ e.target.closest(".nh-n-r").querySelector("[data-sl]").focus(); return; }
      var nx = e.target.closest(".nh-n-r").nextElementSibling; if(nx) nx.querySelector("[data-sl]").focus(); else if(e.target.value.trim()) them(); });
    them();
  }
  /* ---------- quản lý duyệt 1 bao: PIN → xem giá, tổng tiền → xác nhận → máy chủ tạo đơn Sapo ---------- */
  function moDuyet(b){
    if(!(data.nguoi_duyet || []).length){ toast("err", "Chưa đặt người duyệt và mã PIN."); return; }
    var xem = null, st = nguoiDuyet(), co = conPin(st);
    var d = hop("Duyệt " + h(tenBao(b)), '<p class="sub">' + h(b.ncc_ten || "") + ' · ' + so(b.sl_kiem) + ' sp · kiểm: ' + h(b.nguoi_kiem) + '</p>' + oPin("nh-d-pin") + '<div id="nh-d-xem"></div>', "Xem đơn", function(d, loi){
      loi("");
      if(!xem) st = d.querySelector("[data-ten]").value;
      var so4 = d.querySelector("[data-pin]").value.trim() || conPin(st); if(!so4){ loi("Nhập mã PIN."); return; }
      var args = { id:b.id, ten:st, pin:so4, viec:"xem" }, nut1 = d.querySelector("[type=submit]");
      if(xem){ args.viec = "day"; args.sua_luc = xem.sua_luc; args.gia = gia(); args.tong_tien = tienTay();
        if(xem.thieu.some(function(k){ return !(args.gia[k] > 0); })){ loi("Điền giá nhập cho mẫu còn thiếu."); return; }
        nut1.textContent = "Đang tạo đơn trên Sapo…"; }
      return mayChu(args).then(function(r){
        if(r.sai_pin){ pin = null; d.querySelector("[data-pin]").value = ""; d.querySelector("#nh-d-pin").hidden = false; }
        else if(!r.mang && !/không có quyền/.test(r.loi || "")) { pin = { ten:st, so:so4, den:Date.now() + 600000 }; localStorage.setItem("nh_duyet", st); }
        if(args.viec === "xem"){
          if(r.loi){ if(r.xong){ nut1.hidden = true; tai(); } return r; }
          if(r.sua_luc !== b.sua_luc){ tai(); return { loi:"Số của bao vừa được sửa. Đóng hộp này rồi mở lại để xem số mới." }; }
          xem = r; d.querySelector("#nh-d-pin").hidden = true; veXem(); nut1.textContent = "Duyệt, tạo đơn Sapo"; return { loi:"thôi" };
        }
        if(r.ok){ localStorage.setItem("nh_ncc", b.ncc_id); toast("ok", "Đã nhập Sapo đơn " + r.ma + " · " + so(r.sl) + " sp, tồn đã cộng." + (r.tong ? "" : " Tổng chưa thanh toán chưa đổi, bấm Cập nhật ở phần tin nhắn.")); tai(); return r; }
        nut1.textContent = "Duyệt, tạo đơn Sapo"; tai();
        if(r.mang){ setTimeout(tai, 8000); return { loi:"Mất mạng, chưa rõ Sapo đã nhận chưa. Đóng hộp này, chờ 2 phút rồi xem lại bao. Bấm Duyệt lại cũng không bị nhập trùng." }; }
        if(r.sua || r.xong) nut1.hidden = true;
        return r;
      });
    });
    function gia(){ var o = {}; d.querySelectorAll("[data-gia]").forEach(function(e){ o[e.dataset.gia] = nguyenGia(e.value); }); return o; }
    function nguyenGia(v){ v = String(v).replace(/[.,\s]/g, ""); return /^\d{3,7}$/.test(v) ? parseInt(v, 10) : 0; }
    function tienTay(){ var g = gia(); return xem.dong.reduce(function(a, x){ return a + x.sl * (x.gia || g[x.goc] || 0); }, 0); }
    function veXem(){
      var m = {}, ds = [];
      xem.dong.forEach(function(x){ if(!m[x.goc]){ m[x.goc] = { goc:x.goc, ten:x.ten, gia:x.gia, tu:x.tu, ngay:x.tu_ngay, sz:[], t:0 }; ds.push(m[x.goc]); } m[x.goc].sz.push(szTin(x.size) + " " + x.sl); m[x.goc].t += x.sl; });
      d.querySelector("#nh-d-xem").innerHTML = lech(b) + ds.map(function(x){
        return '<div class="nh-mau"><div class="nh-mt"><b>' + h(x.ten) + '</b><b>' + so(x.t) + '</b></div><p class="nh-vet">' + h(x.sz.join(", ")) + '</p>' +
          (x.gia ? '<p class="nh-vet">Giá ' + so(x.gia) + 'đ (theo ' + h(x.tu) + ', ' + h(K.fmtDate(x.ngay)) + ') · ' + so(x.gia * x.t) + 'đ</p>' :
            '<div class="nh-form"><label>Chưa có giá nhập, điền giá 1 sp<input data-gia="' + h(x.goc) + '" inputmode="numeric" autocomplete="off" placeholder="vd: 56360"></label></div>') + '</div>'; }).join("") +
        '<p class="nh-nhap">Tổng: <b>' + so(xem.tong_sl) + '</b> sp · <b id="nh-d-tien"></b></p><p class="nh-vet">Đơn tạo ra ở trạng thái chưa thanh toán, tồn Sapo cộng ngay.</p>';
      function t(){ d.querySelector("#nh-d-tien").textContent = so(tienTay()) + "đ"; }
      d.querySelector("#nh-d-xem").oninput = t; t();
    }
    if(co){ d.querySelector("#nh-d-pin").hidden = true; d.querySelector("form").requestSubmit(); } else d.querySelector("[data-pin]").focus();
  }
  function moTin(){
    var hn = K.todayStr(), co = data.ncc.length > 0;
    var d = hop("Tin nhắn gửi nhà cung cấp", '<div class="nh-form">' + (co ? '<label>Nhà cung cấp' + chonNcc("nh-t-ncc", nccNho()) + '</label>' : "") + '<label>Hàng về ngày<input id="nh-t-ngay" type="date" max="' + hn + '" value="' + hn + '"></label></div>' +
      '<textarea id="nh-t-chu" class="nh-ta" rows="12"></textarea><div id="nh-t-luu"></div>', "Chép tin nhắn", function(d, loi){
      if(data.tu_dong && cu() && !confirm("Tổng chưa thanh toán chưa gồm bao vừa nhập Sapo. Vẫn chép?")) return;
      var ta = d.querySelector("#nh-t-chu"), s = ta.value;
      return (navigator.clipboard ? navigator.clipboard.writeText(s) : Promise.reject()).then(function(){ toast("ok", "Đã chép, mở Zalo dán vào là gửi được."); return {}; },
        function(){ ta.focus(); ta.select(); return { loi:"Máy này không tự chép được. Chữ đã được bôi sẵn, giữ vào để chép." }; });
    });
    /* số đọc từ Sapo cũ hơn lần nhập Sapo gần nhất của nhà cung cấp này = chưa gồm bao đó */
    function cu(){ var ncc = co ? d.querySelector("#nh-t-ncc").value : "", s = data.ncc.filter(function(n){ return String(n.ncc_id) === ncc; })[0];
      return !!s && cuaNcc(ncc).some(function(b){ return b.sapo_luc && Date.parse(b.sapo_luc) > Date.parse(s.cap_nhat_luc) + 1000; }); }
    function capNhat(x){
      x.disabled = true; x.textContent = "Đang đọc Sapo…";
      mayChu({ viec:"capnhat" }).then(function(r){ return r.loi ? r : tai().then(function(){ return loadErr ? { loi:loadErr } : r; }); }).then(function(r){
        if(!d.isConnected) return; ve1();
        if(r.loi){ var p = document.createElement("p"); p.className = "nh-canh"; p.textContent = "Chưa cập nhật được: " + r.loi + " Số đang hiện là số cũ."; d.querySelector("#nh-t-luu").prepend(p); }
        else toast("ok", "Đã cập nhật tổng chưa thanh toán."); });
    }
    function ve1(){
      var ncc = co ? d.querySelector("#nh-t-ncc").value : "", ngay = d.querySelector("#nh-t-ngay").value || hn, l = cuaNcc(ncc), ghi = [];
      var s = data.ncc.filter(function(n){ return String(n.ncc_id) === ncc; })[0], cs = l.filter(function(b){ return b.trang_thai === "da_kiem"; }), kn = co ? data.bao.filter(function(b){ return !b.ncc_id; }) : [];
      d.querySelector("#nh-t-chu").value = tinNhan(ncc, ngay);
      if(s) ghi.push('<p class="nh-vet">Tổng chưa thanh toán = ' + s.so_don + ' đơn nhập Đang giao dịch trên Sapo, đọc lúc ' + luc(s.cap_nhat_luc) + '.</p>');
      else ghi.push('<p class="nh-vet">Chưa có số chưa thanh toán từ Sapo nên tin chưa có dòng đó.</p>');
      if(data.tu_dong && cu()) ghi.push('<p class="nh-canh">Có bao nhập Sapo sau lúc đọc số này. Bấm Cập nhật trước khi chép.</p>');
      if(cs.length) ghi.push('<p class="nh-canh">Còn ' + cs.length + ' bao (' + so(tong(cs, "sl_kiem")) + ' sp) đã kiểm nhưng chưa nhập Sapo. Tổng chưa thanh toán ở trên CHƯA gồm phần này. ' + (data.tu_dong ? "Duyệt xong các bao đó rồi hãy gửi." : "Nhập Sapo xong, chờ khoảng 15 phút rồi soạn lại.") + '</p>');
      if(kn.length) ghi.push('<p class="nh-canh">Có ' + kn.length + ' bao chưa chọn nhà cung cấp nên chưa nằm trong tin nào.</p>');
      if(data.tu_dong) ghi.push('<div class="nh-row"><button type="button" class="btn ghost" id="nh-t-cn">Cập nhật số từ Sapo</button></div>');
      d.querySelector("#nh-t-luu").innerHTML = ghi.join("");
      if(data.tu_dong) d.querySelector("#nh-t-cn").onclick = function(){ capNhat(this); };
    }
    d.querySelector("#nh-t-ngay").onchange = ve1;
    if(co) d.querySelector("#nh-t-ncc").onchange = function(){ localStorage.setItem("nh_ncc", this.value); ve1(); };
    ve1();
  }
  function moNcc(b){
    var st = K.state.staffName; if(!st){ toast("err", "Chọn người trực ở đầu trang trước."); return; }
    hop("Nhà cung cấp của " + h(tenBao(b)), '<div class="nh-form"><label>Nhà cung cấp' + chonNcc("nh-c-ncc", nccNho()) + '</label></div>', "Lưu", function(d){
      var v = d.querySelector("#nh-c-ncc").value; localStorage.setItem("nh_ncc", v);
      return lam(null, "nh_dat_ncc", { p_id:b.id, p_ten:st, p_ncc_id:Number(v) }).then(function(r){ if(!r.loi) tai(); return r; });
    });
  }
  function moSuaNhap(b){
    var st = K.state.staffName; if(!st){ toast("err", "Chọn người trực ở đầu trang trước."); return; }
    var xoa = b.trang_thai === "cho_kiem" && view === "ds";
    function sau(){ return tai().then(function(){ var nb = ed && bao(ed.id); if(view === "kiem" && nb){ ed.slBao = String(nb.sl_bao); veKiem(); } }); }
    var d = hop("Sửa " + h(tenBao(b)), '<p class="sub">Nhập: ' + h(b.nguoi_nhap) + ' ' + luc(b.nhap_luc) + '</p><div class="nh-form"><label>Số lượng nhập<input id="nh-s-sl" inputmode="numeric" autocomplete="off" value="' + b.sl_bao + '"></label></div>' + (xoa ? '<button type="button" class="nh-link nh-xoa" id="nh-s-xoa">Xoá bao này</button>' : ""), "Lưu", function(d, loi){
      var n = nguyen(d.querySelector("#nh-s-sl").value); if(!(n > 0)){ loi("Số lượng không đúng."); return; }
      return lam(null, "nh_sua_nhap", { p_id:b.id, p_ten:st, p_sl:n }).then(function(r){ if(!r.loi){ toast("ok", "Đã sửa " + tenBao(b) + " thành " + so(n) + " sp."); sau(); } return r; });
    });
    if(xoa) d.querySelector("#nh-s-xoa").onclick = function(){
      if(!confirm("Xoá " + tenBao(b) + " (" + so(b.sl_bao) + " sp) khỏi danh sách chờ kiểm?")) return;
      lam(this, "nh_viec", { p_id:b.id, p_ten:st, p_viec:"xoa" }, "Đã xoá " + tenBao(b) + ".").then(function(r){ if(r.loi) return; localStorage.removeItem(NHAP + b.id); d.close(); tai(); });
    };
  }

  /* ---------- màn kiểm 1 bao. Lần đếm đầu (bao nhập trước hoặc bao ngoài danh sách): nháp nằm trên máy đang đếm. Sửa bao đã kiểm: không giữ nháp ---------- */
  function khoa(){ return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
  function moKiem(b){
    if(!K.state.staffName){ toast("err", "Chọn người trực ở đầu trang trước."); return; }
    taiCat().then(function(){
      if(!cat){ toast("err", "Chưa tải được danh mục mã hàng, kiểm tra mạng rồi thử lại."); return; }
      /* dau = lần đếm đầu của bao; truoc = bao đã có người nhập trước (ngày, số bao, số nhập cố định) */
      ed = { id:b ? b.id : null, key:b ? String(b.id) : "moi", dau:!b || b.trang_thai === "cho_kiem", truoc:!!(b && b.nguoi_nhap), staff:K.state.staffName, ngay:b ? b.ngay_ve : K.todayStr(),
        soBao:b ? String(b.so_bao) : String(keTiep(K.todayStr())), slBao:b && b.sl_bao ? String(b.sl_bao) : "", mau:[], sl:{}, khoa:khoa() };
      var l = ed.dau ? nhap(ed.key) : null;
      if(l){ ed.mau = l.mau.filter(function(k){ return cat.m[k]; }); ed.sl = l.sl || {};
        if(!b){ ed.slBao = l.slBao || ""; ed.soBao = l.soBao || ed.soBao; ed.khoa = l.khoa || ed.khoa; if(l.ngay && l.luc === K.todayStr()) ed.ngay = l.ngay; } }
      if(b) b.dong.forEach(function(d){ var m = mauCuaSku(d.sku); if(!m) return; if(ed.mau.indexOf(m.key) < 0) ed.mau.push(m.key); ed.sl[d.sku] = String(d.sl); });
      view = "kiem"; veKiem(); window.scrollTo({ top:box.getBoundingClientRect().top + window.scrollY - 12 });
    });
  }
  function veKiem(){
    var b = ed.id && bao(ed.id), hn = K.todayStr();
    box.innerHTML = '<div class="nh-dem"><div class="card"><button type="button" class="nh-link" data-viec="ve">← Danh sách bao</button><h2 class="nh-tieu">' + (b ? (ed.dau ? "Kiểm " : "Sửa ") + h(tenBao(b)) : "Kiểm bao chưa có trong danh sách") + '</h2><p class="sub">Người kiểm: ' + h(b && !ed.dau ? b.nguoi_kiem : ed.staff) + '. Mỗi lần 1 bao, không gộp.</p>' +
      (ed.truoc ? '<p class="nh-nhap">Số nhập: <b>' + so(ed.slBao) + '</b> sp <button type="button" class="nh-link" data-viec="suanhap" data-id="' + ed.id + '">Sửa số nhập</button></p>' :
      '<div class="nh-form"><label>Bao số<input id="nh-sobao" inputmode="numeric" enterkeyhint="next" autocomplete="off" value="' + h(ed.soBao) + '"></label><label>Số ghi trên bao<input id="nh-slbao" inputmode="numeric" enterkeyhint="next" autocomplete="off" placeholder="vd: 240, không có thì để trống" value="' + h(ed.slBao) + '"></label>' +
      '<label>Ngày về<input id="nh-ngay" type="date" max="' + hn + '" value="' + h(ed.ngay) + '"></label></div>') +
      '<div id="nh-mau"></div><label class="field-label" for="nh-tim">Thêm mẫu có trong bao</label><input id="nh-tim" class="nh-in" placeholder="Tìm tên mẫu hoặc mã, vd: Shin, CL01" autocomplete="off"><div id="nh-goi" class="nh-goi"></div></div></div>' +
      '<div class="nh-day" id="nh-day"></div>';
    veMau(); veGoi(); veDay();
  }
  function veMau(){
    el("nh-mau").innerHTML = ed.mau.map(function(k){
      var m = cat.m[k];
      return '<div class="nh-m"><div class="nh-top"><span><b>' + h(m.ten) + '</b> <span class="mono nh-mo">' + h(m.goc) + '</span></span><span><b data-mt="' + h(k) + '"></b> <button type="button" class="nh-link nh-xoa" data-viec="bomau" data-id="' + h(k) + '">Bỏ</button></span></div><div class="nh-o">' +
        m.ma.map(function(x){ return '<label><span>' + (x.size ? szTen(x.size) : "Số lượng") + '</span><input data-sku="' + h(x.sku) + '" inputmode="numeric" enterkeyhint="next" autocomplete="off" value="' + h(ed.sl[x.sku] || "") + '"></label>'; }).join("") + '</div></div>'; }).join("");
  }
  function veGoi(){
    var ds = goiY(el("nh-tim").value);
    el("nh-goi").innerHTML = ds.length ? ds.map(function(x){ return '<button type="button" class="nh-chip" data-viec="themmau" data-id="' + h(x.key) + '">' + h(x.ten) + ' <span class="mono">' + h(x.goc) + '</span></button>'; }).join("") : '<p class="nh-vet">Không có mẫu nào khớp. Mẫu mới phải có trên Sapo trước.</p>';
  }
  function tinh(){
    var t = 0, hong = false, dong = [], theo = {};
    ed.mau.forEach(function(k){ var m = cat.m[k]; theo[k] = 0; m.ma.forEach(function(x){
      var v = String(ed.sl[x.sku] || "").trim(); if(!v) return; var n = nguyen(v);
      if(isNaN(n)){ hong = true; return; } if(!n) return;
      t += n; theo[k] += n; dong.push({ sku:x.sku, ten:m.ten, size:x.size, sl:n }); }); });
    return { t:t, hong:hong, dong:dong, theo:theo };
  }
  function veDay(){
    var r = tinh(), g = nguyen(ed.slBao), saiBao = !!ed.slBao.trim() && !(g > 0), cl = g > 0 ? g - r.t : 0, hong = r.hong || saiBao;
    box.querySelectorAll("[data-mt]").forEach(function(e){ e.textContent = so(r.theo[e.dataset.mt]); });
    box.querySelectorAll("[data-sku]").forEach(function(e){ e.classList.toggle("sai", !!e.value.trim() && isNaN(nguyen(e.value))); });
    var d = el("nh-day"); d.className = "nh-day " + (hong ? "lech" : g > 0 && r.t ? (cl ? "lech" : "khop") : "");
    d.innerHTML = '<div><strong>' + so(r.t) + (g > 0 ? " / " + so(g) : "") + '</strong> <span aria-live="polite">' +
      (saiBao ? "Số ghi trên bao không đúng" : r.hong ? "Có ô không phải số" : !r.t ? "Chưa điền số nào" : !(g > 0) ? "sản phẩm đã đếm" : !cl ? "Đã khớp" : cl > 0 ? "Còn thiếu " + so(cl) : "Đang thừa " + so(-cl)) + '</span></div>' +
      '<div class="nh-row"><button type="button" class="btn small" data-viec="luu"' + (r.t && !hong ? "" : " disabled") + '>' + (cl && r.t ? "Lưu dù đang lệch " + so(Math.abs(cl)) : data.tu_dong ? "Gửi quản lý duyệt" : "Lưu bao này") + '</button>' +
      (ed.dau ? '<button type="button" class="btn ghost" data-viec="tam">Lưu tạm</button>' : "") + '</div>';
  }
  function nhoTam(){ if(!ed.dau) return; try{ localStorage.setItem(NHAP + ed.key, JSON.stringify({ mau:ed.mau, sl:ed.sl, slBao:ed.slBao, soBao:ed.soBao, ngay:ed.ngay, luc:K.todayStr(), khoa:ed.khoa })); }catch(e){} }
  function luu(btn){
    var r = tinh(), g = nguyen(ed.slBao), sb = ed.truoc || !ed.soBao.trim() ? null : nguyen(ed.soBao);
    if(!ed.ngay){ toast("err", "Chọn ngày về."); return; }
    if(sb !== null && !(sb > 0)){ toast("err", "Số bao không đúng."); return; }
    if(g > 0 && g !== r.t && !confirm((ed.truoc ? "Số nhập " : "Bao ghi ") + so(g) + ", bạn đếm " + so(r.t) + " (" + (g > r.t ? "thiếu " : "thừa ") + so(Math.abs(g - r.t)) + ").\nĐã đếm lại chưa? Bấm OK để lưu theo số đếm được.")) return;
    var dau = ed.dau, key = ed.key;
    lam(btn, "nh_luu", { p_id:ed.id, p_staff:ed.staff, p_ngay:ed.truoc ? null : ed.ngay, p_so_bao:sb, p_sl_bao:g > 0 ? g : null, p_dong:r.dong, p_khoa:ed.id ? null : ed.khoa }).then(function(x){
      if(x.loi) return;
      if(dau) localStorage.removeItem(NHAP + key);
      dong(); toast("ok", (data.tu_dong ? "Đã gửi quản lý duyệt: Bao " : "Đã lưu Bao ") + x.so_bao + " · " + so(x.tong) + " sp.");
    });
  }
  function dong(){ view = "ds"; ed = null; ve(); tai(); }

  /* ---------- sự kiện ---------- */
  function bam(e){
    var x = e.target.closest("[data-viec]"); if(!x) return;
    var v = x.dataset.viec, id = x.dataset.id, b = bao(id), st = K.state.staffName;
    if(v === "moi") return moKiem(null);
    if(v === "nhap") return moNhap();
    if(v === "tin") return moTin();
    if(v === "ncc") return moNcc(b);
    if(v === "suanhap") return moSuaNhap(b);
    if(v === "sua" || v === "kiem") return moKiem(b);
    if(v === "duyet") return moDuyet(b);
    if(v === "xem"){ openIds[id] = !openIds[id]; return ve(); }
    if(v === "ve"){ if(!ed.dau && !confirm("Bỏ các số vừa sửa?")) return; nhoTam(); return dong(); }
    if(v === "themmau"){ ed.mau.push(id); el("nh-tim").value = ""; veMau(); veGoi(); veDay(); nhoTam();
      var o = box.querySelectorAll(".nh-m"); o[o.length - 1].querySelector("input").focus(); return; }
    if(v === "bomau"){ var m = cat.m[id]; if(m.ma.some(function(s){ return ed.sl[s.sku]; }) && !confirm("Bỏ " + m.ten + " và các số đã điền?")) return;
      ed.mau.splice(ed.mau.indexOf(id), 1); m.ma.forEach(function(s){ delete ed.sl[s.sku]; }); veMau(); veGoi(); veDay(); nhoTam(); return; }
    if(v === "tam"){ nhoTam(); dong(); return toast("ok", "Đã lưu trên máy này. Chạm lại vào bao đó để đếm nốt."); }
    if(v === "luu") return luu(x);
    if(!st) return toast("err", "Chọn người trực ở đầu trang trước.");
    if(v === "sapo"){ var con = b.dong.filter(function(d){ return !daGo[b.id + "|" + d.sku]; }).length;
      if(con && con < b.dong.length && !confirm("Còn " + con + " dòng chưa đánh dấu đã gõ vào Sapo. Vẫn báo đã nhập xong?")) return;
      return lam(x, "nh_viec", { p_id:b.id, p_ten:st, p_viec:"sapo" }, "Đã đánh dấu nhập Sapo: " + tenBao(b) + ".").then(tai); }
    if(v === "tay"){ if(!confirm(tenBao(b) + ": chỉ bấm khi đơn này đã được gõ tay lên Sapo. Đánh dấu đã nhập?")) return;
      return lam(x, "nh_viec", { p_id:b.id, p_ten:st, p_viec:"sapo" }, "Đã đánh dấu nhập Sapo: " + tenBao(b) + ".").then(tai); }
    if(v === "bosapo" && b.sapo_id) return hop("Duyệt lại " + h(tenBao(b)), '<p class="sub">Chỉ dùng khi đơn ' + h(b.sapo_ma) + ' đã huỷ trên Sapo. Máy sẽ kiểm lại trên Sapo trước.</p>' + oPin("nh-g-pin"), "Đưa về chờ duyệt", function(d){
      st = d.querySelector("[data-ten]").value;
      return mayChu({ viec:"go", id:b.id, ten:st, pin:d.querySelector("[data-pin]").value.trim() || conPin(st) }).then(function(r){ return r.loi ? r : lam(null, "nh_viec", { p_id:b.id, p_ten:st, p_viec:"bo_sapo" }, "Đã đưa " + tenBao(b) + " về mục chờ duyệt.").then(function(q){ tai(); return q; }); }); });
    if(v === "bosapo") return lam(x, "nh_viec", { p_id:b.id, p_ten:st, p_viec:"bo_sapo" }, "Đã đưa " + tenBao(b) + " về mục chưa nhập Sapo.").then(tai);
    if(v === "xoa"){ if(!confirm("Xoá " + tenBao(b) + " và " + so(b.sl_kiem) + " sản phẩm đã đếm?")) return;
      return lam(x, "nh_viec", { p_id:b.id, p_ten:st, p_viec:"xoa" }, "Đã xoá " + tenBao(b) + ".").then(tai); }
  }
  function go(e){
    var t = e.target;
    if(t.id === "nh-tim") return veGoi();
    if(t.id === "nh-sobao"){ ed.soBao = t.value; return nhoTam(); }
    if(t.id === "nh-slbao"){ ed.slBao = t.value; veDay(); return nhoTam(); }
    if(t.id === "nh-ngay"){ ed.ngay = t.value; return nhoTam(); }
    if(t.dataset.sku){ ed.sl[t.dataset.sku] = t.value; veDay(); nhoTam(); }
  }

  var CSS = ".nh-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px}.nh-row .btn{margin-top:0;width:auto;min-height:40px}.nh-mo{color:var(--ink-3);font-weight:400;font-size:12px}" +
    ".nh-tong{display:flex;gap:12px 36px;flex-wrap:wrap}.nh-tong div{display:flex;flex-direction:column}.nh-tong strong{font:700 20px Sora,sans-serif;font-variant-numeric:tabular-nums}" +
    ".nh-h{font-size:14px;margin:20px 0 8px}.nh-luoi{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(340px,100%),1fr));gap:12px;align-items:start}" +
    ".nh-bao{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);padding:14px;min-width:0}.nh-top{display:flex;justify-content:space-between;gap:10px;align-items:baseline}.nh-so{font-variant-numeric:tabular-nums;white-space:nowrap}" +
    ".nh-vet{font-size:12px;color:var(--ink-2);margin:4px 0 0}.nh-ten{overflow-wrap:anywhere;min-width:0}.nh-canh,.nh-khop{font-size:12.5px;font-weight:600;padding:8px 10px;border-radius:8px;margin:10px 0 0}.nh-canh{background:var(--crit-soft);color:var(--crit-ink)}.nh-luu{background:var(--warn-soft);color:var(--warn-ink)}.nh-khop{background:var(--good-soft);color:var(--good-ink)}" +
    ".nh-dong{margin-top:10px;border-top:1px solid var(--border-soft)}.nh-mau{padding:8px 0 4px;border-bottom:1px solid var(--border-soft)}.nh-mt{display:flex;justify-content:space-between;gap:10px;font-size:14.5px}.nh-ln{display:grid;grid-template-columns:64px 1fr auto;gap:8px;align-items:center;width:100%;padding:5px 8px;margin:2px 0;border:0;border-radius:8px;background:none;font:inherit;color:var(--ink);text-align:left;font-variant-numeric:tabular-nums}.nh-ln .mono{color:var(--ink-2);font-size:13px}.nh-ln b{font-size:15px}.nh-ln small,.nh-o small{font-weight:500;color:var(--ink-3,var(--ink-2));font-size:11px}button.nh-ln{cursor:pointer;min-height:40px;background:var(--surface-2)}button.nh-ln[aria-pressed=true]{background:var(--ok-soft,#e3f1e6);color:var(--ink-2);text-decoration:line-through}button.nh-ln[aria-pressed=true] .nh-s1:before{content:'✓ ';text-decoration:none;display:inline-block}" +
    ".nh-form[hidden],.nh-dlg .btn[hidden]{display:none!important}.nh-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:10px}.nh-form label,.nh-gd label,.nh-o label{display:block;font-size:12px;font-weight:600;color:var(--ink-2)}" +
    ".nh-form input,.nh-form select,.nh-gd input,.nh-o input,.nh-in{width:100%;font:600 16px inherit;font-family:inherit;padding:9px 10px;margin-top:4px;border:1.5px solid var(--border);border-radius:9px;background:var(--surface-2);color:var(--ink);min-height:42px}" +
    ".nh-form :focus,.nh-gd :focus,.nh-o :focus,.nh-in:focus{outline:2px solid var(--accent);outline-offset:0}.nh-o input.sai{border-color:var(--crit)}" +
    ".nh-gd{display:grid;grid-template-columns:1fr 2fr auto;gap:8px;align-items:end;margin-top:10px}.nh-gd .btn{min-height:42px}.nh-m{border-top:1px solid var(--border-soft);padding:12px 0}.nh-o{display:grid;grid-template-columns:repeat(auto-fill,minmax(82px,1fr));gap:8px;margin-top:6px}" +
    ".nh-chip{border:1px solid var(--border);background:var(--surface);color:var(--ink);border-radius:9px;padding:9px 12px;margin:8px 8px 0 0;font-size:13px;font-weight:600;cursor:pointer}.nh-chip .mono{color:var(--ink-3);font-weight:400;font-size:12px}.nh-chip:hover{background:var(--accent-soft)}" +
    ".nh-chon{display:flex;justify-content:space-between;align-items:center;gap:10px;width:100%;min-height:52px;margin-top:8px;padding:10px 14px;border:1.5px solid var(--border);border-radius:10px;background:var(--surface-2);color:var(--ink);font:inherit;font-size:14.5px;text-align:left;cursor:pointer}.nh-chon span{color:var(--ink-2);font-size:13px;white-space:nowrap}.nh-chon.khop{border-color:var(--good);background:var(--good-soft)}.nh-chon.khop span{color:var(--good-ink);font-weight:700}.nh-link{border:0;background:none;color:var(--accent);font-weight:600;font-size:13px;padding:6px 0;cursor:pointer}.nh-xoa,.btn.ghost.nh-xoa{color:var(--crit-ink)}.nh-tieu{font-size:18px!important;margin-top:6px!important}" +
    ".nh-day{position:fixed;left:50%;transform:translateX(-50%);bottom:8px;width:min(1148px,calc(100% - 24px));z-index:40;padding:12px 14px;border-radius:var(--radius);border:1.5px solid var(--border);background:var(--surface);box-shadow:var(--shadow);display:flex;flex-wrap:wrap;gap:8px 20px;justify-content:space-between;align-items:center}.nh-day strong{font:700 22px Sora,sans-serif;font-variant-numeric:tabular-nums;margin-right:6px}.nh-day .nh-row{margin:0}.nh-day.lech{border-color:var(--crit)}.nh-day.lech span{color:var(--crit-ink);font-weight:600}.nh-day.khop{border-color:var(--good)}.nh-day.khop span{color:var(--good-ink);font-weight:600}" +
    ".nh-dlg{border:0;border-radius:14px;padding:20px;width:min(460px,calc(100vw - 24px));background:var(--surface);color:var(--ink);box-shadow:0 18px 50px rgba(0,0,0,.28)}.nh-dlg::backdrop{background:rgba(22,20,18,.55)}.nh-dlg h2{font-size:17px;margin:0 0 6px}.nh-err{color:var(--crit-ink);font-weight:600;font-size:13px;margin:10px 0 0}.nh-err:empty{display:none}" +
    ".nh-ta{width:100%;margin-top:10px;padding:10px;border:1.5px solid var(--border);border-radius:9px;background:var(--surface-2);color:var(--ink);font:15px/1.45 inherit;font-family:inherit;resize:vertical}.nh-vet .nh-link{padding:0 4px;min-height:0}.nh-ngay{font-size:13.5px;font-weight:700;margin:14px 0 0}.nh-cho{display:flex;gap:12px;align-items:center}.nh-cho .nh-chon{flex:1;min-width:0}.nh-cho .nh-link{margin-top:8px;padding:10px 4px}.nh-nhap{font-size:15px;margin:10px 0 0}.nh-nhap .nh-link{margin-left:10px}.nh-gd.nh-n-r{grid-template-columns:90px 1fr}.nh-dlg #nh-n-them{margin-top:8px}" +
    "#nh-box:has(.nh-dem)~#nh-toast{bottom:130px}.nh-dem{padding-bottom:130px}.nh-m .nh-xoa{margin-left:14px}" +
    /* điện thoại là chính (chủ shop chốt 22/12/2026). --kb = chiều cao bàn phím đang mở */
    "@media (max-width:760px){.nh-goi{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}.nh-goi>p{grid-column:1/-1}.nh-chip{margin:0;min-height:52px;text-align:left;padding:8px 10px;line-height:1.3}.nh-chip .mono{display:block}" +
    ".nh-o{grid-template-columns:1fr 1fr;gap:8px 14px}.nh-o label{display:flex;align-items:center;gap:8px;font-size:15px;color:var(--ink)}.nh-o label span{flex:0 0 46px;line-height:1.1}.nh-o label small{display:block}.nh-o input{flex:1;min-width:0;margin-top:0;scroll-margin-bottom:90px;min-height:50px;font-size:20px;text-align:center}.nh-form input,.nh-form select,.nh-gd input,.nh-in,.nh-gd .btn{min-height:48px}.nh-link{min-height:44px;padding:6px 4px}" +
    ".nh-row .btn{min-height:48px;font-size:14px;flex:1 1 auto}.nh-row .btn:first-child{flex:1 1 100%}.nh-row .btn.ghost:first-child{flex:0 1 auto}.nh-dlg .seg button{flex:1;min-height:48px;font-size:15px;justify-content:center}" +
    ".nh-day{bottom:var(--kb,0px);width:100%;border-radius:14px 14px 0 0;border-width:2px 0 0;padding:10px 16px calc(10px + env(safe-area-inset-bottom))}.nh-day>div{width:100%}.nh-day .nh-row .btn{min-height:46px}.nh-go .nh-day .nh-row{display:none}.nh-go .nh-day{padding-bottom:10px}" +
    ".nh-dem{padding-bottom:190px}#nh-box:has(.nh-dem)~#nh-toast{bottom:170px}" +
    ".nh-dlg{width:100%;max-width:100%;margin:auto 0 var(--kb,0px);border-radius:16px 16px 0 0;padding:18px 16px calc(16px + env(safe-area-inset-bottom));max-height:calc(100dvh - var(--kb,0px) - 24px);overflow-y:auto}" +
    ".nh-tong{gap:10px;display:grid;grid-template-columns:1fr 1fr}.nh-tong strong{font-size:16px}" +
    ".nh-bang table{min-width:0;display:block}.nh-bang thead{display:none}.nh-bang tbody{display:block}.nh-bang tr{display:grid;grid-template-columns:1fr auto;gap:2px 10px;padding:8px 12px;border-bottom:1px solid var(--border-soft)}.nh-bang td{border:0;padding:3px 0}.nh-bang td:nth-child(even){text-align:right}.nh-bang td[colspan]{grid-column:1/-1}.nh-bang td:nth-child(5):empty{display:none}}" +
    "#nh-toast{position:fixed;left:50%;transform:translateX(-50%);bottom:16px;z-index:50;max-width:calc(100vw - 32px);box-shadow:var(--shadow)}";

  return {
    init:function(k){
      K = k; box = el("nh-box"); badge = el("nhap-badge");
      var s = document.createElement("style"); s.textContent = CSS; document.head.appendChild(s);
      box.addEventListener("click", bam); box.addEventListener("input", go);
      /* bàn phím điện thoại che mất đáy trang: đo phần bị che để nâng thanh tổng + hộp nhập lên trên bàn phím */
      var vv = window.visualViewport;
      function banPhim(){ var kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)); if(vv.scale > 1.05) kb = 0;
        document.documentElement.style.setProperty("--kb", kb + "px"); document.documentElement.classList.toggle("nh-go", kb > 120); }
      if(vv){ vv.addEventListener("resize", banPhim); vv.addEventListener("scroll", banPhim); }
      /* Enter / nút "Tiếp" trên bàn phím: nhảy sang ô size kế tiếp */
      box.addEventListener("click", function(e){ var x = e.target.closest("[data-tick]"); if(!x) return; var k = x.dataset.tick; daGo[k] = !daGo[k]; x.setAttribute("aria-pressed", !!daGo[k]); });
      box.addEventListener("keydown", function(e){ if(e.key !== "Enter" || !(e.target.dataset.sku || e.target.id === "nh-slbao" || e.target.id === "nh-sobao")) return; e.preventDefault();
        var o = [].slice.call(box.querySelectorAll("#nh-sobao,#nh-slbao,[data-sku]")), n = o[o.indexOf(e.target) + 1]; n ? n.focus() : e.target.blur(); });
      /* mở thẳng tab bằng đường link .../#nhap (lưu ra màn hình chính điện thoại) */
      tai().then(function(){ if(loaded && location.hash === "#nhap") el("nhap-tab").click(); });
      /* Supabase bản miễn phí chỉ cho tải 5 GB/tháng (đã vượt 23/12/2026): đang mở tab 8 thì 30 giây đọc lại 1 lần, không mở thì 10 phút */
      var nhip = 0;
      /* chủ shop 23/12/2026: 2h-8h sáng không ai dùng Sổ Kho -> không tự đọc lại */
      setInterval(function(){ nhip++; var h = new Date().getHours(); if(h >= 2 && h < 8) return; if(!document.hidden && (!el("panel-nhap").hidden || nhip % 20 === 0)) tai(); }, 30000);
    },
    open:function(){ el("nhap-tab").scrollIntoView({ block:"nearest", inline:"center" }); if(K && view === "ds"){ ve(); tai(); } }
  };
})();
