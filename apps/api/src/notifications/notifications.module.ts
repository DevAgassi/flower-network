import { Module } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.module.js';
import { NotificationRetention } from './notification-retention.service.js';
import { NotificationSender } from './notification-sender.service.js';
import { NOTIFICATION_CHANNEL_LIST } from './notification-channel.js';
import {
  createNotificationChannels,
  NotificationChannels,
} from './notification-channels.js';
import { NotificationRenderer } from './notification-renderer.js';
import { NotificationsController } from './notifications.controller.js';
import { Notifications } from './notifications.service.js';

/**
 * Notifications (NTF-01): messages to customers and staff behind the
 * `NotificationChannel` interface (ADR-5). Other modules import this one and
 * call `Notifications.enqueue(tx, …)` in their own transaction. The channels
 * are the ones named by `NOTIFICATION_CHANNELS`; an empty list turns
 * notifications off.
 */
@Module({
  controllers: [NotificationsController],
  providers: [
    Notifications,
    NotificationChannels,
    NotificationRenderer,
    NotificationSender,
    NotificationRetention,
    {
      provide: NOTIFICATION_CHANNEL_LIST,
      useFactory: createNotificationChannels,
      inject: [AppConfigService],
    },
  ],
  exports: [Notifications],
})
export class NotificationsModule {}
