/**
 * 同用户串行闸：生成中拒绝重复提交（沿用 zhubao 的简单策略）。
 * 进程内存即可——任务在请求内同步完成，无跨进程队列。
 */
const busy = new Set<string>()

export function tryAcquireUserSlot(userId: string): boolean {
  if (busy.has(userId)) return false
  busy.add(userId)
  return true
}

export function releaseUserSlot(userId: string): void {
  busy.delete(userId)
}