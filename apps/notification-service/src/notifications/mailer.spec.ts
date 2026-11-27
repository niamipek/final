import { isReservedTestAddress } from './mailer';

describe('isReservedTestAddress: không gửi thật tới domain dành cho test', () => {
  it.each(['a@example.test', 'pm-x@EXAMPLE.TEST', 'b@example.com', 'c@mail.example.org', 'd@foo.invalid', 'e@x.localhost', 'f@shop.example'])('%s → file', (to) => {
    expect(isReservedTestAddress(to)).toBe(true);
  });
  it.each(['quyen@gmail.com', 'a@myexample.com', 'b@example.com.vn', 'c@test.vn'])('%s → gửi thật', (to) => {
    expect(isReservedTestAddress(to)).toBe(false);
  });
});
