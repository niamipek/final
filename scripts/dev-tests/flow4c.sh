# Luồng 4c: trả tiền đổi chuyến qua payment-service (P1 với changeId → BI2 → IPN → payment.succeeded purpose CHANGE)
S="$(cd "$(dirname "$0")" && pwd)"; cd "$S/../.."
J() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const r=new Function("j","return "+process.argv[1])(j);console.log(typeof r==="string"?r:JSON.stringify(r))}catch(e){console.log("ERR",e.message,s.slice(0,300))}})' "$1"; }
UH=(-H "x-user-id: 66666666-6666-6666-6666-666666666666" -H "Content-Type: application/json")
P=localhost:3004/api/payments
D=$(date -d '+6 days' +%F)
SR=$(curl -s "localhost:3002/api/flights/search?from=HAN&to=SGN&departDate=$D&adults=1")
# chuyến rẻ nhất (gói STANDARD) làm chuyến cũ, chuyến đắt hơn làm chuyến mới
read OLD NEW <<<"$(echo "$SR" | J '(()=>{const f=j.outbound.map(x=>({id:x.id,p:x.fares.find(f=>f.fareFamilyCode==="ECO_STANDARD").price})).sort((a,b)=>a.p-b.p);return f[0].id+" "+f[f.length-1].id})()')"
export NEW
cat > "$TEMP/b8.json" <<JSON
{"segments":[{"flightId":"$OLD","fareFamilyCode":"ECO_STANDARD","direction":"OUT"}],
 "passengers":[{"type":"ADT","fullName":"Hồ Quang Hiếu","dob":"1992-07-07","gender":"MALE","idNumber":"001092000777"}],
 "contact":{"email":"hieu@example.com","phone":"0934567890"}}
JSON
B=$(curl -s "${UH[@]}" --data-binary @"$TEMP/b8.json" localhost:3003/api/bookings | J 'j.id')
URL=$(curl -s "${UH[@]}" -d "{\"bookingId\":\"$B\"}" $P/vnpay | J 'j.paymentUrl')
echo "pay booking: $(curl -s "$P/vnpay/ipn?$(node "$S/vnp.js" "$URL" 00)")"
for i in $(seq 1 10); do curl -s "${UH[@]}" localhost:3003/api/bookings/$B | grep -q CONFIRMED && break; sleep 1; done
echo "quote: $(curl -s "${UH[@]}" "localhost:3003/api/bookings/$B/change-quote?newFlightId=$NEW" | J '[j.fareDiff, j.changeFee, j.amount]')"
C=$(curl -s "${UH[@]}" -d "{\"newFlightId\":\"$NEW\"}" localhost:3003/api/bookings/$B/change); CID=$(echo "$C" | J 'j.pendingChange?.id ?? j.changeId ?? j.id')
echo "change requested: $CID"
RC=$(curl -s "${UH[@]}" -d "{\"bookingId\":\"$B\",\"changeId\":\"$CID\"}" $P/vnpay); CURL=$(echo "$RC" | J 'j.paymentUrl')
echo "P1 change: $(echo "$RC" | J '[j.purpose, j.amount]')"
echo "ipn: $(curl -s "$P/vnpay/ipn?$(node "$S/vnp.js" "$CURL" 00)")"
sleep 4
echo "booking after: $(curl -s "${UH[@]}" localhost:3003/api/bookings/$B | J '[j.status, j.segments[0].flightId===process.env.NEW?"new flight":"OLD flight", j.amounts.paid, j.pendingChange]')"
echo "P1 change again (409): $(curl -s "${UH[@]}" -d "{\"bookingId\":\"$B\",\"changeId\":\"$CID\"}" $P/vnpay | J 'j.errorCode')"
echo "payments: $(curl -s "${UH[@]}" $P/bookings/$B | J 'j.map(p=>[p.purpose,p.status,p.amount])')"
