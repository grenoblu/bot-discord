import { Events, MessageFlags } from 'discord.js';
import { handleMusicButton } from '../music/buttons.js';
import { handleNobarInteraction } from '../lk21/buttons.js';
import { handleMenuButton } from '../menu/helpMenu.js';
import { handleSfmButton } from '../commands/sfm.js';

export default {
  name: Events.InteractionCreate,
  async execute(interaction) {
    if (interaction.isButton() || interaction.isStringSelectMenu()) {
      const handler = interaction.customId.startsWith('nobarlk:')
        ? handleNobarInteraction
        : interaction.isButton() && interaction.customId.startsWith('music:')
          ? handleMusicButton
          : interaction.isButton() && interaction.customId.startsWith('sfm:')
            ? handleSfmButton
            : interaction.isButton() && interaction.customId.startsWith('menu:')
              ? handleMenuButton
              : null;
      if (handler) {
        try {
          await handler(interaction);
        } catch (error) {
          if (error.code === 10062) {
            console.warn(`⚠️ Tombol ${interaction.customId} expired sebelum sempat dibalas (10062).`);
            return;
          }
          console.error('❌ Error button:', error);
          if (!interaction.replied && !interaction.deferred) {
            await interaction
              .reply({ content: 'error nih', flags: MessageFlags.Ephemeral })
              .catch(() => {});
          } else if (!interaction.replied) {
            // Sudah deferUpdate/deferReply (mis. katalog nobar): balas via followUp.
            await interaction
              .followUp({ content: 'error nih, coba lagi ya', flags: MessageFlags.Ephemeral })
              .catch(() => {});
          }
        }
      }
      return;
    }

    if (!interaction.isChatInputCommand()) return;

    const command = interaction.client.commands.get(interaction.commandName);
    if (!command) {
      console.warn(`⚠️ Command "${interaction.commandName}" tidak ditemukan.`);
      return;
    }

    try {
      await command.execute(interaction);
    } catch (error) {
      console.error(`❌ Error saat menjalankan /${interaction.commandName}:`, error);
      if (error.code === 10062) return; // interaction sudah expired, tidak bisa dibalas

      const payload = {
        content: 'error nih, coba lagi bentar ya',
        flags: MessageFlags.Ephemeral,
      };
      try {
        if (interaction.replied || interaction.deferred) {
          await interaction.followUp(payload);
        } else {
          await interaction.reply(payload);
        }
      } catch (replyError) {
        console.error('❌ Gagal mengirim pesan error:', replyError.message);
      }
    }
  },
};
