# Luồng 3: hãng delay rồi hủy chuyến (F14) -> booking cập nhật giờ, rồi CANCELLED + hoàn 100%
S="$(cd "$(dirname "$0")" && pwd)"
cd "$S/../.."
J() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const r=new Function("j","return "+process.argv[1])(j);console.log(typeof r==="string"?r:JSON.stringify(r))}catch(e){console.log("ERR",e.message,s.slice(0,300))}})' "$1"; }
U=33333333-3333-3333-3333-333333333333
UH=(-H "x-user-id: $U" -H "Content-Type: application/json")
AH=(-H "x-user-id: 99999999-9999-9999-9999-999999999999" -H "x-user-role: ADMIN" -H "Content-Type: application/json")
SQL() { docker exec final-booking-db-1 psql -U app -d booking -tAc "$1"; }
D=$(date -d '+4 days' +%F)
F=$(curl -s "localhost:3002/api/flights/search?from=HAN&to=SGN&departDate=$D&adults=1&sort=departTime" | J 'j.outbound.at(-1).id')
echo "flight $F"
cat > "$TEMP/b5.json" <<JSON
{"segments":[{"flightId":"$F","fareFamilyCode":"ECO_STANDARD","direction":"OUT"}],
 "passengers":[{"type":"ADT","fullName":"Võ Minh Tâm","dob":"1990-03-03","gender":"MALE","idNumber":"001090000333"}],
 "contact":{"email":"tam@example.com","phone":"0912345678"}}
JSON
R=$(curl -s "${UH[@]}" --data-binary @"$TEMP/b5.json" localhost:3003/api/bookings); B5=$(echo "$R" | J 'j.id'); T=$(echo "$R" | J 'j.amounts.total')
SEG=$(echo "$R" | J 'j.segments[0].id')
curl -s -X PUT "${UH[@]}" -d "{\"selections\":[{\"passengerId\":\"$(echo "$R" | J 'j.passengers[0].id')\",\"segmentId\":\"$SEG\",\"seatNo\":\"12A\"}]}" localhost:3003/api/bookings/$B5/seats | J '"seat fee="+j.amounts.seats'
T=$(curl -s "${UH[@]}" localhost:3003/api/bookings/$B5 | J 'j.amounts.total')
node "$S/pub.js" payment.succeeded "{\"bookingId\":\"$B5\",\"paymentId\":\"pay-b5\",\"purpose\":\"BOOKING\",\"amount\":$T,\"paidAt\":\"$(date -u +%FT%TZ)\"}" >/dev/null
for i in $(seq 1 8); do curl -s "${UH[@]}" localhost:3003/api/bookings/$B5 | grep -q CONFIRMED && break; sleep 1; done
echo "B5 confirmed: $(curl -s "${UH[@]}" localhost:3003/api/bookings/$B5 | J '[j.status, j.amounts.paid, j.segments[0].departAt]')"
# booking PENDING cùng chuyến
R6=$(curl -s "${UH[@]}" --data-binary @"$TEMP/b5.json" localhost:3003/api/bookings); B6=$(echo "$R6" | J 'j.id')
echo "B6 pending: $(echo "$R6" | J 'j.status')"

OLD=$(curl -s "${UH[@]}" localhost:3003/api/bookings/$B5 | J 'j.segments[0].departAt')
NEW=$(node -e "console.log(new Date(Date.parse('$OLD')+2*3600e3).toISOString())")
echo "=== DELAY to $NEW"
curl -s -X PATCH "${AH[@]}" -d "{\"status\":\"DELAYED\",\"newDepartAt\":\"$NEW\"}" localhost:3002/api/admin/flights/$F/status | J '[j.status, j.departAt]'
sleep 4
echo "B5 after delay: $(curl -s "${UH[@]}" localhost:3003/api/bookings/$B5 | J '[j.status, j.segments[0].flightStatus, j.segments[0].departAt]')"
SQL "select event_type from outbox where payload->'data'->>'bookingId'='$B5' order by created_at"

echo "=== CANCEL flight"
curl -s -X PATCH "${AH[@]}" -d '{"status":"CANCELLED"}' localhost:3002/api/admin/flights/$F/status | J 'j.status'
sleep 4
echo "B5 after cancel: $(curl -s "${UH[@]}" localhost:3003/api/bookings/$B5 | J '[j.status, j.cancelReason, j.amounts.paid, j.amounts.refund, j.segments[0].flightStatus, j.actions.checkin]')"
echo "B6 after cancel: $(curl -s "${UH[@]}" localhost:3003/api/bookings/$B6 | J '[j.status, j.cancelReason, j.amounts.refund]')"
SQL "select event_type, payload->'data'->>'refundAmount' from outbox where payload->'data'->>'bookingId' in ('$B5','$B6') and event_type='booking.cancelled'"
echo "cancel again (expect 409): $(curl -s -X PATCH "${AH[@]}" -d '{"status":"CANCELLED"}' localhost:3002/api/admin/flights/$F/status | J 'j.errorCode')"
echo "new booking on cancelled flight: $(curl -s "${UH[@]}" --data-binary @"$TEMP/b5.json" localhost:3003/api/bookings | J 'j.errorCode')"
