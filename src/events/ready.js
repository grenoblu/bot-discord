import { ActivityType, Events } from 'discord.js';

export default {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    console.log(`✅ Login sebagai ${client.user.tag} (${client.user.id})`);
    client.user.setActivity('/help', { type: ActivityType.Listening });
  },
};
