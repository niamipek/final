# Luồng 4: payment-service với VNPay giả lập (vnp.js ký IPN bằng VNPAY_HASH_SECRET trong .env)
# Cần: flight 3002, booking 3003, payment 3004 đang chạy.
S="$(cd "$(dirname "$0")" && pwd)"; cd "$S/../.."
J() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const r=new Function("j","return "+process.argv[1])(j);console.log(typeof r==="string"?r:JSON.stringify(r))}catch(e){console.log("ERR",e.message,s.slice(0,300))}})' "$1"; }
U=44444444-4444-4444-4444-444444444444
UH=(-H "x-user-id: $U" -H "Content-Type: application/json")
OH=(-H "x-user-id: 55555555-5555-5555-5555-555555555555" -H "Content-Type: application/json")
AH=(-H "x-user-id: 99999999-9999-9999-9999-999999999999" -H "x-user-role: ADMIN")
P=localhost:3004/api/payments
ipn() { curl -s "$P/vnpay/ipn?$(node "$S/vnp.js" "$@")"; }
st() { curl -s "${UH[@]}" localhost:3003/api/bookings/$B | J "$1"; }

D=$(date -d '+5 days' +%F)
F=$(curl -s "localhost:3002/api/flights/search?from=HAN&to=SGN&departDate=$D&adults=1&sort=departTime" | J 'j.outbound[1].id')
cat > "$TEMP/b7.json" <<JSON
{"segments":[{"flightId":"$F","fareFamilyCode":"ECO_STANDARD","direction":"OUT"}],
 "passengers":[{"type":"ADT","fullName":"Đặng Thùy Linh","dob":"1995-05-05","gender":"FEMALE","idNumber":"001195000555"}],
 "contact":{"email":"linh@example.com","phone":"0901234567"}}
JSON
R=$(curl -s "${UH[@]}" --data-binary @"$TEMP/b7.json" localhost:3003/api/bookings); B=$(echo "$R" | J 'j.id')
echo "booking $(echo "$R" | J '[j.pnr, j.amounts.total]')"

echo "=== P1"
echo "other user (404): $(curl -s "${OH[@]}" -d "{\"bookingId\":\"$B\"}" $P/vnpay | J 'j.errorCode')"
R1=$(curl -s "${UH[@]}" -d "{\"bookingId\":\"$B\",\"bankCode\":\"NCB\"}" $P/vnpay); URL1=$(echo "$R1" | J 'j.paymentUrl')
echo "url1: $(echo "$R1" | J '[j.amount, j.txnRef, j.reused]')"
echo "same again (reused): $(curl -s "${UH[@]}" -d "{\"bookingId\":\"$B\"}" $P/vnpay | J '[j.txnRef, j.reused]')"
echo "url host: ${URL1%%\?*}"
PID=$(echo "$R" | J 'j.passengers[0].id'); SEG=$(echo "$R" | J 'j.segments[0].id')
curl -s -X PUT "${UH[@]}" -d "{\"selections\":[{\"passengerId\":\"$PID\",\"segmentId\":\"$SEG\",\"seatNo\":\"4A\"}]}" localhost:3003/api/bookings/$B/seats | J '"after seat total="+j.amounts.total'
R2=$(curl -s "${UH[@]}" -d "{\"bookingId\":\"$B\"}" $P/vnpay); URL2=$(echo "$R2" | J 'j.paymentUrl'); T=$(echo "$R2" | J 'j.amount')
echo "url2 (new): $(echo "$R2" | J '[j.amount, j.reused]')"

echo "=== P2 IPN errors"
echo "bad signature: $(ipn "$URL2" 00 '' bad)"
echo "wrong amount:  $(ipn "$URL2" 00 1000)"
echo "unknown txn:   $(curl -s "$P/vnpay/ipn?$(node "$S/vnp.js" "$(echo "$URL2" | sed 's/vnp_TxnRef=[A-Z0-9]*/vnp_TxnRef=NOPE123/')" 00)")"
echo "=== customer cancels on VNPay (24)"
echo "ipn: $(ipn "$URL2" 24)"; sleep 2
echo "booking still: $(st 'j.status')"
R3=$(curl -s "${UH[@]}" -d "{\"bookingId\":\"$B\"}" $P/vnpay); URL3=$(echo "$R3" | J 'j.paymentUrl')
echo "url3 after failure: $(echo "$R3" | J '[j.amount, j.reused]')"
echo "=== pay OK"
Q=$(node "$S/vnp.js" "$URL3" 00)
echo "ipn: $(curl -s "$P/vnpay/ipn?$Q")"
echo "ipn again (02): $(curl -s "$P/vnpay/ipn?$Q")"
for i in $(seq 1 10); do st 'j.status' | grep -q CONFIRMED && break; sleep 1; done
echo "booking: $(st '[j.status, j.amounts.paid, j.passengers[0].segments[0].ticketNo]')"
echo "P3 return: $(curl -s "$P/vnpay/return?$Q" | J '[j.valid, j.success, j.message, j.payment.status]')"
echo "P3 tampered: $(curl -s "$P/vnpay/return?${Q/vnp_Amount=/vnp_Amount=1}" | J '[j.valid, j.success]')"

echo "=== late payment on cancelled url1 (booking already CONFIRMED -> rejected -> refund)"
echo "ipn: $(ipn "$URL1" 00)"; sleep 4
echo "P4 me: $(curl -s "${UH[@]}" $P/me | J 'j.data.map(p=>[p.status,p.amount,p.refunds.map(r=>r.status+":"+r.reason)])')"

echo "=== customer cancels booking"
echo "quote: $(curl -s "${UH[@]}" localhost:3003/api/bookings/$B/refund-quote | J '[j.rule, j.refundAmount]')"
curl -s -X POST "${UH[@]}" localhost:3003/api/bookings/$B/cancel | J '"cancel: "+j.status+" refund="+j.amounts.refund'
sleep 4
echo "P5: $(curl -s "${UH[@]}" $P/bookings/$B | J 'j.map(p=>[p.status,p.amount,p.refundedAmount,p.refunds.map(r=>r.status+":"+r.amount+":"+r.reason)])')"
echo "P7 FAILED: $(curl -s "${AH[@]}" "localhost:3004/api/admin/refunds?status=FAILED&bookingId=$B" | J 'j.data.map(r=>[r.id,r.amount,r.reason,r.message])')"
echo "B=$B" > "$TEMP/pay.env"
