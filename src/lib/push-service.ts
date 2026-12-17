import webPush from 'web-push';
import prisma from "@/lib/prisma";
import { env } from "@/Env";

webPush.setVapidDetails(
  'mailto:suporte@afroscholars.academy',
  env.VAPID_PUBLIC_KEY,
  env.VAPID_PRIVATE_KEY,
);

export type PushPayload = {
  title: string;
  body: string;
  url: string;
  tag: string;
  /** Mantém a notificação no ecrã até o utilizador reagir. */
  destaque?: boolean;
  /** Ícone da notificação (caminho do frontend); sem ele, o ícone da app. */
  icon?: string;
};

export class PushService {
  static async sendToUser(userId: string, title: string, body: string, url: string = '/') {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { pushSubscription: true },
    });

    await PushService.entregar(userId, user?.pushSubscription, { title, body, url, tag: 'community-message' });
  }

  /** Envia o mesmo push a vários utilizadores; quem não ativou as notificações é ignorado. */
  static async enviarParaUtilizadores(userIds: string[], payload: PushPayload) {
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return;
    const utilizadores = await prisma.user.findMany({
      where: { id: { in: ids }, pushSubscription: { not: null } },
      select: { id: true, pushSubscription: true },
    });
    await Promise.all(utilizadores.map((u) => PushService.entregar(u.id, u.pushSubscription, payload)));
  }

  static async entregar(userId: string, subscricao: string | null | undefined, payload: PushPayload) {
    if (!subscricao) return;

    try {
      await webPush.sendNotification(JSON.parse(subscricao), JSON.stringify(payload));
    } catch (error: any) {
      if (error.statusCode === 410 || error.statusCode === 404) {
        await prisma.user.update({
          where: { id: userId },
          data: { pushSubscription: null },
        });
        return;
      }
      console.error(`[push] Falha ao enviar para ${userId}:`, error?.message);
    }
  }

  static async notifyCommunityMembers(
    comunidadeId: string,
    senderName: string,
    messageContent: string,
    excludeUserId: string,
    routePrefix: string = '',
  ) {
    const members = await prisma.communityMember.findMany({
      where: { comunidadeId, usuarioId: { not: excludeUserId } },
      select: { usuarioId: true },
    });

    if (members.length === 0) return;

    const shortContent = messageContent.substring(0, 120);
    const link = `${routePrefix}/comunidades/${comunidadeId}`;

    const notificationData = {
      titulo: `💬 ${senderName} enviou uma mensagem`,
      content: shortContent,
      tipo: 'COMUNIDADE' as const,
      link,
      entidade: 'comunidade',
      entidadeId: comunidadeId,
    };

    const notificationRecords = members.map(m => ({
      ...notificationData,
      userId: m.usuarioId,
    }));

    await prisma.notification.createMany({ data: notificationRecords });

    for (const member of members) {
      PushService.sendToUser(member.usuarioId, notificationData.titulo, notificationData.content, link);
    }
  }
}
