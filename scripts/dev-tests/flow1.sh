# Luồng chính: tạo booking khứ hồi → chọn ghế → dịch vụ → voucher → BI1 → payment.succeeded → vé
S="$(cd "$(dirname "$0")" && pwd)"; cd "$S/../.."
J() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);const f=new Function("j","return "+process.argv[1]);const r=f(j);console.log(typeof r==="string"?r:JSON.stringify(r))}catch(e){console.log("PARSE",s.slice(0,400))}})' "$1"; }
U=11111111-1111-1111-1111-111111111111
H=(-H "x-user-id: $U" -H "x-user-role: CUSTOMER" -H "Content-Type: application/json")
K=$(grep ^INTERNAL_API_KEY .env | cut -d= -f2-)
D1=$(date -d '+4 day' +%F); D2=$(date -d '+6 day' +%F)
OUT=$(curl -s "localhost:3002/api/flights/search?from=SGN&to=HAN&departDate=$D1&adults=2" | J 'j.outbound[0].id')
INB=$(curl -s "localhost:3002/api/flights/search?from=HAN&to=SGN&departDate=$D2&adults=2" | J 'j.outbound[1].id')
echo "OUT=$OUT IN=$INB"
BODY=$(cat <<JSON
{"segments":[{"flightId":"$OUT","fareFamilyCode":"ECO_STANDARD","direction":"OUT"},{"flightId":"$INB","fareFamilyCode":"ECO_STANDARD","direction":"IN"}],
 "passengers":[
  {"type":"ADT","fullName":"Nguyễn Văn An","dob":"1990-05-10","gender":"MALE","idNumber":"079090001234"},
  {"type":"ADT","fullName":"Trần Thị Bình","dob":"1992-08-20","gender":"FEMALE","idNumber":"079092005678"},
  {"type":"CHD","fullName":"Nguyễn Minh Khôi","dob":"2018-03-15","gender":"MALE"},
  {"type":"INF","fullName":"Nguyễn Bảo Ngọc","dob":"2025-12-01","gender":"FEMALE","accompanyingAdultIndex":1}],
 "contact":{"email":"demo@example.com","phone":"0912345678"}}
JSON
)
printf "%s" "$BODY" > "$TEMP/body.json"; R=$(curl -s "${H[@]}" --data-binary @"$TEMP/body.json" localhost:3003/api/bookings)
echo "$R" | J '({pnr:j.pnr,status:j.status,amounts:j.amounts,expiresAt:j.expiresAt,err:j.errorCode,d:j.details})'
B=$(echo "$R" | J 'j.id'); echo "B=$B" > "$TEMP/last.env"
SEG_OUT=$(echo "$R" | J 'j.segments.find(s=>s.direction==="OUT").id')
P0=$(echo "$R" | J 'j.passengers[0].id'); P1=$(echo "$R" | J 'j.passengers[1].id'); P2=$(echo "$R" | J 'j.passengers[2].id'); P3=$(echo "$R" | J 'j.passengers[3].id')
echo "--- EXIT for CHD (expect 400)"; curl -s -X PUT "${H[@]}" -d "{\"selections\":[{\"segmentId\":\"$SEG_OUT\",\"passengerId\":\"$P2\",\"seatNo\":\"12C\"}]}" localhost:3003/api/bookings/$B/seats | J '[j.errorCode,j.message]'
echo "--- EXIT for adult with infant (expect 400)"; curl -s -X PUT "${H[@]}" -d "{\"selections\":[{\"segmentId\":\"$SEG_OUT\",\"passengerId\":\"$P1\",\"seatNo\":\"12C\"}]}" localhost:3003/api/bookings/$B/seats | J '[j.errorCode]'
echo "--- seats ok: P0 12A(EXIT 120k) P1 4B(FRONT 80k) P2 7C(STD free)"; curl -s -X PUT "${H[@]}" -d "{\"selections\":[{\"segmentId\":\"$SEG_OUT\",\"passengerId\":\"$P0\",\"seatNo\":\"12A\"},{\"segmentId\":\"$SEG_OUT\",\"passengerId\":\"$P1\",\"seatNo\":\"4B\"},{\"segmentId\":\"$SEG_OUT\",\"passengerId\":\"$P2\",\"seatNo\":\"7C\"}]}" localhost:3003/api/bookings/$B/seats | J '({amounts:j.amounts,seats:j.passengers.map(p=>p.segments[0].seatNo+"/"+p.segments[0].seatFee)})'
echo "--- baggage for INF (expect 400)"; curl -s -X PUT "${H[@]}" -d "{\"items\":[{\"segmentId\":\"$SEG_OUT\",\"passengerId\":\"$P3\",\"code\":\"BAG10\"}]}" localhost:3003/api/bookings/$B/ancillaries | J 'j.errorCode'
echo "--- ancillaries ok"; curl -s -X PUT "${H[@]}" -d "{\"items\":[{\"segmentId\":\"$SEG_OUT\",\"passengerId\":\"$P0\",\"code\":\"BAG20\"},{\"segmentId\":\"$SEG_OUT\",\"passengerId\":\"$P0\",\"code\":\"MEAL_PHO\"}]}" localhost:3003/api/bookings/$B/ancillaries | J 'j.amounts'
echo "--- voucher GIAM10"; curl -s "${H[@]}" -d '{"code":"GIAM10"}' localhost:3003/api/bookings/$B/voucher | J 'j.amounts'
echo "--- other user sees 404"; curl -s -H "x-user-id: other" localhost:3003/api/bookings/$B | J 'j.statusCode'
echo "--- BI1"; curl -s -H "X-Internal-Key: $K" localhost:3003/internal/bookings/$B | J 'j'
