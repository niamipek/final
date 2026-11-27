// node pub.js <type> '<json>'  — publish một event giả lập lên RabbitMQ (dev)
const path = require('path');
const root = path.resolve(__dirname, '../..');
const { RabbitService, makeEvent, loadDevEnv } = require(path.join(root, 'libs/common/dist'));
loadDevEnv(path.join(root, 'apps/booking-service'));
(async () => {
  const r = new RabbitService('devtool', process.env.RABBITMQ_URL);
  await r.onModuleInit?.();
  const ev = makeEvent(process.argv[2], JSON.parse(process.argv[3]));
  await r.publish(ev);
  console.log('published', ev.type, ev.eventId);
  setTimeout(() => process.exit(0), 300);
})();
