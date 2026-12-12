import crypto from 'node:crypto';

export const config = { api: { bodyParser: false } };

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function verifySignature(req, rawBody) {
  const signature = req.headers['x-signature-ed25519'];
  const timestamp = req.headers['x-signature-timestamp'];
  const publicKeyHex = process.env.DISCORD_PUBLIC_KEY;
  if (!signature || !timestamp || !publicKeyHex) return false;

  const der = Buffer.concat([
    Buffer.from('302a300506032b6570032100', 'hex'),
    Buffer.from(publicKeyHex, 'hex'),
  ]);
  const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
  const message = Buffer.concat([Buffer.from(timestamp), rawBody]);
  return crypto.verify(null, message, key, Buffer.from(signature, 'hex'));
}

function snowflakeCreatedAt(id) {
  return Number((BigInt(id) >> 22n) + 1420070400000n);
}

async function handleServerInfo(interaction) {
  const guildId = interaction.guild_id;
  let guild = interaction.guild ?? {};
  let ownerId = guild.owner_id;

  if (process.env.DISCORD_TOKEN) {
    try {
      const res = await fetch(`https://discord.com/api/v10/guilds/${guildId}?with_counts=true`, {
        headers: { Authorization: `Bot ${process.env.DISCORD_TOKEN}` },
      });
      if (res.ok) {
        const fetched = await res.json();
        guild = { ...guild, ...fetched };
        ownerId = fetched.owner_id;
      }
    } catch {
      // Pakai data payload saja.
    }
  }

  const embed = {
    title: guild.name ?? 'server',
    color: 0x5865f2,
    thumbnail: guild.icon
      ? { url: `https://cdn.discordapp.com/icons/${guildId}/${guild.icon}.png?size=256` }
      : undefined,
    fields: [
      ...(ownerId ? [{ name: 'owner', value: `<@${ownerId}>`, inline: true }] : []),
      {
        name: 'member',
        value: `${guild.approximate_member_count ?? guild.member_count ?? '?'}`,
        inline: true,
      },
    ],
    footer: { text: 'cx corps (vercel)' },
  };
  return { type: 4, data: { embeds: [embed] } };
}

function handleUserInfo(interaction) {
  const option = interaction.data.options?.find((o) => o.name === 'user');
  const userId = option?.value ?? interaction.member?.user?.id;
  const user = interaction.data.resolved?.users?.[userId] ?? interaction.member?.user ?? {};
  const member = interaction.data.resolved?.members?.[userId];
  const created = snowflakeCreatedAt(userId);

  const fields = [
    { name: 'ID', value: String(userId), inline: true },
    {
      name: 'akun dibuat',
      value: `<t:${Math.floor(created / 1000)}:F>`,
      inline: true,
    },
  ];
  if (member?.joined_at) {
    fields.push({
      name: 'join server',
      value: `<t:${Math.floor(Date.parse(member.joined_at) / 1000)}:F>`,
      inline: true,
    });
  }

  const embed = {
    title: user.username ?? 'user',
    color: 0x5865f2,
    thumbnail: user.avatar
      ? {
          url: `https://cdn.discordapp.com/avatars/${userId}/${user.avatar}.${user.avatar.startsWith('a_') ? 'gif' : 'png'}?size=256`,
        }
      : undefined,
    fields,
    footer: { text: 'cx corps (vercel)' },
  };
  return { type: 4, data: { embeds: [embed] } };
}

function handleCommand(interaction) {
  switch (interaction.data.name) {
    case 'ping':
      return { type: 4, data: { content: 'pong!' } };
    case 'help':
      return {
        type: 4,
        data: {
          embeds: [
            {
              title: 'menu',
              color: 0x5865f2,
              description: [
                '**/ping** — cek ping bot',
                '**/serverinfo** — info server',
                '**/userinfo** — info user',
                '**/help** — menu command',
              ].join('\n'),
              footer: { text: 'versi vercel: musik tidak tersedia' },
            },
          ],
        },
      };
    case 'serverinfo':
      return handleServerInfo(interaction);
    case 'userinfo':
      return handleUserInfo(interaction);
    default:
      return { type: 4, data: { content: 'command tidak dikenal', flags: 64 } };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'method not allowed' });
  }

  const rawBody = await readRawBody(req);
  if (!verifySignature(req, rawBody)) {
    return res.status(401).json({ error: 'invalid signature' });
  }

  const interaction = JSON.parse(rawBody.toString('utf8'));

  // Discord PING untuk validasi endpoint URL
  if (interaction.type === 1) {
    return res.status(200).json({ type: 1 });
  }

  if (interaction.type === 2) {
    try {
      const response = await handleCommand(interaction);
      return res.status(200).json(response);
    } catch (error) {
      console.error('Error handler:', error);
      return res.status(200).json({
        type: 4,
        data: { content: 'error nih, coba lagi bentar ya', flags: 64 },
      });
    }
  }

  return res.status(400).json({ error: 'unknown interaction type' });
}
