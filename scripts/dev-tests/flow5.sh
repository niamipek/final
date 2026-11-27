# Luồng 5: mọi thứ đi qua API Gateway (:3000): định tuyến, JWT, chống giả header, RBAC, Swagger gộp,
# đặt vé + thanh toán end-to-end, rate limit. Cần đủ 6 service đang chạy.
S="$(cd "$(dirname "$0")" && pwd)"; cd "$S/../.."
J() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const r=new Function("j","return "+process.argv[1])(j);console.log(typeof r==="string"?r:JSON.stringify(r))}catch(e){console.log("ERR",e.message,s.slice(0,300))}})' "$1"; }
G=localhost:3000
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
envval() { grep -E "^$1=" .env | head -1 | cut -d= -f2- | sed -E 's/^"(.*)"$/\1/'; }

echo "=== routing"
echo "docs page: $(code $G/docs) · spec servers: $(curl -s $G/docs/specs/booking-service.json | J 'j.servers[0].url+" paths="+Object.keys(j.paths).length')"
echo "unknown route: $(curl -s $G/api/nothing | J 'j.statusCode+" "+j.errorCode')"
echo "internal hidden: $(curl -s -H 'X-Internal-Key: guess' $G/internal/bookings/x | J 'j.statusCode+" "+j.errorCode')"
echo "public search: $(code "$G/api/airports")"

echo "=== auth"
EMAIL="gw$(date +%s)@example.test"; PASS="Gw$(date +%s)pass"
printf '{"email":"%s","password":"%s","fullName":"Trần Gateway","phone":"0911222333"}' "$EMAIL" "$PASS" > "$TEMP/reg.json"
echo "register: $(code -H 'Content-Type: application/json' --data-binary @"$TEMP/reg.json" $G/api/auth/register)"
printf '{"email":"%s","password":"%s"}' "$EMAIL" "$PASS" > "$TEMP/login.json"
TOKEN=$(curl -s -H 'Content-Type: application/json' --data-binary @"$TEMP/login.json" $G/api/auth/login | J 'j.accessToken')
UH=(-H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json")
ME=$(curl -s "${UH[@]}" $G/api/users/me | J "j.email"); echo "me: $([ "$ME" = "$EMAIL" ] && echo ok || echo "wrong ($ME)")"
echo "spoofed x-user-id, no token (401): $(curl -s -H 'x-user-id: 11111111-1111-1111-1111-111111111111' $G/api/bookings/me | J 'j.statusCode')"
echo "spoofed role ADMIN with customer token (403): $(curl -s "${UH[@]}" -H 'x-user-role: ADMIN' $G/api/admin/bookings | J 'j.statusCode+" "+j.errorCode')"
echo "bad token (401): $(curl -s -H 'Authorization: Bearer abc.def.ghi' $G/api/bookings/me | J 'j.errorCode')"
echo "malformed header (401): $(curl -s -H 'Authorization: Token x' $G/api/bookings/me | J 'j.errorCode')"
echo "admin no token (401): $(curl -s $G/api/admin/payments | J 'j.statusCode')"
printf '{"email":"%s","password":"%s"}' "$(envval ADMIN_EMAIL)" "$(envval ADMIN_PASSWORD)" > "$TEMP/admin.json"
ATOKEN=$(curl -s -H 'Content-Type: application/json' --data-binary @"$TEMP/admin.json" $G/api/auth/login | J 'j.accessToken'); rm -f "$TEMP/admin.json" "$TEMP/login.json" "$TEMP/reg.json"
AH=(-H "Authorization: Bearer $ATOKEN")
for p in admin/users admin/flights admin/bookings admin/vouchers admin/payments admin/refunds admin/notifications admin/reports/sales admin/reports/revenue admin/reports/load-factor; do printf "%s=%s " "$p" "$(code "${AH[@]}" "$G/api/$p")"; done; echo

echo "=== booking + payment end-to-end"
D=$(date -d '+7 days' +%F)
F=$(curl -s "$G/api/flights/search?from=SGN&to=HAN&departDate=$D&adults=1" | J 'j.outbound[0].id')
cat > "$TEMP/b9.json" <<JSON
{"segments":[{"flightId":"$F","fareFamilyCode":"ECO_FLEX","direction":"OUT"}],
 "passengers":[{"type":"ADT","fullName":"Trần Gateway","dob":"1993-09-09","gender":"MALE","idNumber":"001093000999"}],
 "contact":{"email":"$EMAIL","phone":"0911222333"}}
JSON
CID=gwtest-$(date +%s)
R=$(curl -s -D "$TEMP/h.txt" "${UH[@]}" -H "X-Correlation-Id: $CID" --data-binary @"$TEMP/b9.json" $G/api/bookings); B=$(echo "$R" | J 'j.id'); PNR=$(echo "$R" | J 'j.pnr')
echo "booking $PNR $(echo "$R" | J 'j.status') · echoed cid: $(grep -i '^x-correlation-id' "$TEMP/h.txt" | tr -d '\r' | cut -d' ' -f2)"
URL=$(curl -s "${UH[@]}" -d "{\"bookingId\":\"$B\"}" $G/api/payments/vnpay | J 'j.paymentUrl')
echo "IPN via gateway (no JWT): $(curl -s "$G/api/payments/vnpay/ipn?$(node "$S/vnp.js" "$URL" 00)")"
for i in $(seq 1 10); do curl -s "${UH[@]}" $G/api/bookings/$B | grep -q CONFIRMED && break; sleep 1; done
echo "status: $(curl -s "${UH[@]}" $G/api/bookings/$B | J '[j.status, j.passengers[0].segments[0].ticketNo]')"
echo "my payments: $(curl -s "${UH[@]}" $G/api/payments/me | J 'j.data.map(p=>p.status+":"+p.amount)')"
LT=$(curl -s -H 'Content-Type: application/json' -d "{\"pnr\":\"$PNR\",\"lastName\":\"tran\"}" $G/api/bookings/lookup | J 'j.lookupToken')
echo "guest lookup via gateway: $(curl -s -H "X-Lookup-Token: $LT" $G/api/bookings/$B | J '[j.pnr, j.contact.phone]')"
sleep 3
echo "cid in booking log: $(grep -c "$CID" "$TEMP/booking.log") lines"

echo "=== rate limit"
for i in 1 2 3 4 5 6; do c=$(code -H 'Content-Type: application/json' -d '{"email":"nobody@example.test","password":"Wrong1234"}' $G/api/auth/login); printf "%s " "$c"; done; echo "(login: 5 then 429)"
for i in $(seq 1 11); do c=$(code -H 'Content-Type: application/json' -d '{"pnr":"AAAAAA","lastName":"x"}' $G/api/bookings/lookup); printf "%s " "$c"; done; echo "(lookup: 10 then 429)"
curl -s -D - -o /dev/null -H 'Content-Type: application/json' -d '{"pnr":"AAAAAA","lastName":"x"}' $G/api/bookings/lookup | grep -i -E "retry-after|x-ratelimit" | tr -d '\r' | tr '\n' ' '; echo
n=0; for i in $(seq 1 110); do [ "$(code $G/api/airports)" = 429 ] && { n=$i; break; }; done; echo "default limit hit at request #$n in this window"
