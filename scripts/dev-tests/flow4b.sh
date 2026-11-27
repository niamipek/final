# Luồng 4b: admin xử lý lại refund FAILED (chạy payment-service với VNPAY_REFUND_MODE=record), báo cáo doanh thu
S="$(cd "$(dirname "$0")" && pwd)"; cd "$S/../.."; source "$TEMP/pay.env"
J() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const r=new Function("j","return "+process.argv[1])(j);console.log(typeof r==="string"?r:JSON.stringify(r))}catch(e){console.log("ERR",e.message,s.slice(0,300))}})' "$1"; }
UH=(-H "x-user-id: 44444444-4444-4444-4444-444444444444")
AH=(-H "x-user-id: 99999999-9999-9999-9999-999999999999" -H "x-user-role: ADMIN")
A=localhost:3004/api/admin
echo "non-admin (403): $(curl -s "${UH[@]}" $A/refunds | J 'j.statusCode')"
for id in $(curl -s "${AH[@]}" "$A/refunds?status=FAILED&bookingId=$B" | J 'j.data.map(r=>r.id).join(" ")'); do
  echo "retry $id: $(curl -s -X POST "${AH[@]}" $A/refunds/$id/retry | J '[j.status, j.mode, j.amount, j.reason]')"
done
echo "retry again (409): $(curl -s -X POST "${AH[@]}" $A/refunds/$id/retry | J 'j.errorCode')"
for i in $(seq 1 10); do curl -s "${UH[@]}" localhost:3003/api/bookings/$B | grep -q REFUNDED && break; sleep 1; done
echo "booking: $(curl -s "${UH[@]}" localhost:3003/api/bookings/$B | J '[j.status, j.amounts.refund]')"
echo "P5: $(curl -s "${UH[@]}" localhost:3004/api/payments/bookings/$B | J 'j.map(p=>[p.status,p.amount,p.refundedAmount,p.rejectReason])')"
echo "P6: $(curl -s "${AH[@]}" "$A/payments?bookingId=$B&status=SUCCESS" | J '[j.meta.total, j.data.map(p=>p.txnRef)]')"
echo "P9 day: $(curl -s "${AH[@]}" "$A/reports/revenue" | J 'j.totals')"
echo "P9 month: $(curl -s "${AH[@]}" "$A/reports/revenue?groupBy=month" | J 'j.data')"
