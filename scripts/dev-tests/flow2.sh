# Luồng 2: check-in + lookup PNR (chuyến sáng mai, trong cửa sổ 24h), hủy/hoàn booking B, hết hạn, hãng hủy chuyến
S="$(cd "$(dirname "$0")" && pwd)"
cd "$S/../.."; source "$TEMP/last.env"
J() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const r=new Function("j","return "+process.argv[1])(j);console.log(typeof r==="string"?r:JSON.stringify(r))}catch(e){console.log("ERR",e.message,s.slice(0,300))}})' "$1"; }
U2=22222222-2222-2222-2222-222222222222
UH=(-H "x-user-id: $U2" -H "Content-Type: application/json")
until curl -s localhost:3003/health >/dev/null; do sleep 1; done
TOM=$(date -d tomorrow +%F)
F=$(curl -s "localhost:3002/api/flights/search?from=SGN&to=DAD&departDate=$TOM&adults=2&sort=departTime" | J 'j.outbound[0].id')
cat > "$TEMP/b2.json" <<JSON
{"segments":[{"flightId":"$F","fareFamilyCode":"ECO_SAVER","direction":"OUT"}],
 "passengers":[{"type":"ADT","fullName":"Lê Hoàng Long","dob":"1985-01-01","gender":"MALE","idNumber":"001085000111"},
  {"type":"ADT","fullName":"Phạm Thu Hà","dob":"1987-02-02","gender":"FEMALE","idNumber":"001087000222"},
  {"type":"INF","fullName":"Lê Gia Bảo","dob":"2025-06-01","gender":"MALE","accompanyingAdultIndex":0}],
 "contact":{"email":"long@example.com","phone":"0987654321"}}
JSON
R=$(curl -s "${UH[@]}" --data-binary @"$TEMP/b2.json" localhost:3003/api/bookings); B2=$(echo "$R" | J 'j.id'); PNR=$(echo "$R" | J 'j.pnr'); T=$(echo "$R" | J 'j.amounts.total')
echo "B2 $PNR total=$T checkinOpen=$(echo "$R" | J 'j.segments[0].checkin.open')"
echo "--- check-in before payment (expect 409)"; curl -s "${UH[@]}" -d "{\"segmentId\":\"$(echo "$R" | J 'j.segments[0].id')\"}" localhost:3003/api/bookings/$B2/check-in | J 'j.errorCode'
node "$S/pub.js" payment.succeeded "{\"bookingId\":\"$B2\",\"paymentId\":\"pay-b2\",\"purpose\":\"BOOKING\",\"amount\":$T,\"paidAt\":\"$(date -u +%FT%TZ)\"}" >/dev/null
for i in $(seq 1 8); do curl -s "${UH[@]}" localhost:3003/api/bookings/$B2 | grep -q CONFIRMED && break; sleep 1; done
echo "--- lookup wrong name (404)"; curl -s -H "Content-Type: application/json" -d "{\"pnr\":\"$PNR\",\"lastName\":\"Tran\"}" localhost:3003/api/bookings/lookup | J 'j.statusCode'
LT=$(curl -s -H "Content-Type: application/json" -d "{\"pnr\":\"${PNR,,}\",\"lastName\":\"pham\"}" localhost:3003/api/bookings/lookup | J 'j.lookupToken')
echo "--- lookup ok, masked: $(curl -s -H "X-Lookup-Token: $LT" localhost:3003/api/bookings/$B2 | J '[j.contact.phone, j.passengers[0].idNumber, j.actions]')"
echo "--- lookup token on other booking (404)"; curl -s -H "X-Lookup-Token: $LT" localhost:3003/api/bookings/$B | J 'j.statusCode'
SEG=$(curl -s -H "X-Lookup-Token: $LT" localhost:3003/api/bookings/$B2 | J 'j.segments[0].id')
echo "--- check-in via lookup token (auto-assign together)"; curl -s -H "X-Lookup-Token: $LT" -H "Content-Type: application/json" -d "{\"segmentId\":\"$SEG\"}" localhost:3003/api/bookings/$B2/check-in | J 'j.boardingPasses?.map(b=>[b.passengerName,b.seatNo,b.gate,b.boardingPassNo,b.boardingAt]) ?? j'
echo "--- status: $(curl -s "${UH[@]}" localhost:3003/api/bookings/$B2 | J 'j.status')"
echo "--- cancel checked-in (expect 409)"; curl -s -X POST "${UH[@]}" localhost:3003/api/bookings/$B2/cancel | J 'j.errorCode'
echo
echo "=== cancel booking B (user 1)"
U1H=(-H "x-user-id: 11111111-1111-1111-1111-111111111111" -H "Content-Type: application/json")
curl -s -X POST "${U1H[@]}" localhost:3003/api/bookings/$B/cancel | J '[j.status, j.amounts.refund, j.cancelReason]'
node "$S/pub.js" payment.refunded "{\"bookingId\":\"$B\",\"paymentId\":\"pay-1\",\"refundId\":\"rf-1\",\"amount\":1,\"reason\":\"CUSTOMER\"}" >/dev/null
for i in $(seq 1 8); do curl -s "${U1H[@]}" localhost:3003/api/bookings/$B | grep -q REFUNDED && break; sleep 1; done
echo "after payment.refunded: $(curl -s "${U1H[@]}" localhost:3003/api/bookings/$B | J 'j.status')"
echo
echo "=== expiry: booking with past expires_at"
R3=$(curl -s "${UH[@]}" --data-binary @"$TEMP/b2.json" localhost:3003/api/bookings); B3=$(echo "$R3" | J 'j.id')
curl -s "${UH[@]}" -d '{"code":"MOTLAN"}' localhost:3003/api/bookings/$B3/voucher | J '"voucher MOTLAN used: discount="+j.amounts.discount'
R4=$(curl -s "${UH[@]}" --data-binary @"$TEMP/b2.json" localhost:3003/api/bookings); B4=$(echo "$R4" | J 'j.id')
echo "MOTLAN on 2nd booking (expect VOUCHER_EXHAUSTED): $(curl -s "${UH[@]}" -d '{"code":"MOTLAN"}' localhost:3003/api/bookings/$B4/voucher | J 'j.errorCode')"
docker exec $(docker ps -qf name=booking-db) psql -U app -d booking -tAc "update bookings set expires_at = now() - interval '1 minute' where id='$B3'" >/dev/null
echo "B3=$B3" >> "$TEMP/last.env"; echo "B4=$B4" >> "$TEMP/last.env"; echo "B2=$B2" >> "$TEMP/last.env"
