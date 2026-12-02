/** 按 Glow 的规则重试当前主线任务，兼容带历史消息 ID 的命令。@author xiuyu.yi */
import type { Command } from 'commander';
import type { CommandContext } from '../shared.js';
import { runtime, businessWrite, withWait, waitOptions } from '../shared.js';
import { object } from '../../contracts/value.js';
import { CliError } from '../../output/exit-codes.js';
import { latestPrimaryAgentMessage } from '../../conversation/insufficient-credits.js';

export function registerRetry(chat: Command, context: CommandContext): void {
  withWait(
    chat.command('retry <sessionId> [messageId]').description('自动重试当前主线最新的失败任务'),
  ).action(
    async (sessionId: string, _legacyMessageId: string | undefined, _options: unknown, command: Command) => {
      const service = await runtime(context, command);
      const view = await service.conversation.recently(sessionId);
      if (view.session.sessionId !== sessionId)
        throw new CliError('PROTOCOL_ERROR', '返回的项目不匹配，请刷新后重试', { sessionId });

      const latest = latestPrimaryAgentMessage(view);
      if (latest?.status !== -1) {
        const notices: Record<number, string> = {
          0: '当前任务正在运行，无需重试。',
          1: '当前任务已经完成，无需重试。',
          4: '当前任务正在等待响应。',
          10: '当前任务已排队，无需重试。',
        };
        context.output.write({
          sessionId,
          messageId: latest?.messageId,
          messageStatus: latest?.status,
          retried: false,
          notice: notices[latest?.status ?? -1] ?? '当前没有可重试的主线任务。',
        });
        return;
      }
      const response = await businessWrite(context, service, sessionId, async () => {
        await service.command.checkBalance(sessionId);
        return service.command.retry(sessionId, latest.messageId);
      });
      const receipt = object(response);
      if (receipt.sessionId != null && receipt.sessionId !== sessionId)
        throw new CliError('OUTCOME_UNKNOWN', '重试回执的项目不匹配，请查看当前项目进度。', { sessionId });
      context.output.log('正在重试当前主线任务。');
      context.output.write(
        await service.accepted(receipt, sessionId, object(command.opts()).wait !== false, {
          ...waitOptions(command),
          waitForRetry: true,
        }),
      );
    },
  );
}
