import { Logger } from '@nestjs/common';

const timers = new Set<NodeJS.Timeout>();

/**
 * Chạy `fn` định kỳ mỗi `ms` mili-giây (thay cho @Cron). Lần chạy trước chưa xong thì bỏ qua lượt này,
 * lỗi chỉ ghi log để job không chết. Các job an toàn khi chạy nhiều instance vì đều dựa trên
 * điều kiện trong DB (UPDATE ... WHERE trạng thái cũ) hoặc khóa dòng SKIP LOCKED.
 */
export function scheduleEvery(name: string, ms: number, fn: () => Promise<unknown>) {
  const logger = new Logger(`Job:${name}`);
  let running = false;
  const t = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await fn();
    } catch (e) {
      logger.error(e instanceof Error ? e.stack ?? e.message : String(e));
    } finally {
      running = false;
    }
  }, ms);
  t.unref();
  timers.add(t);
  return () => {
    clearInterval(t);
    timers.delete(t);
  };
}

/** Dừng mọi job (gọi khi shutdown / trong test). */
export function stopAllJobs() {
  for (const t of timers) clearInterval(t);
  timers.clear();
}
