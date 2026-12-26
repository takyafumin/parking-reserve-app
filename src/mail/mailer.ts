import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";

export interface Message {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(message: Message): Promise<void>;
}

export const consoleMailer: Mailer = {
  async send({ to, subject, text }) {
    console.log(`\n--- メール ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n--------------\n`);
  },
};

export function createSesMailer(from: string, client: SESv2Client = new SESv2Client({})): Mailer {
  return {
    async send({ to, subject, text }) {
      await client.send(
        new SendEmailCommand({
          FromEmailAddress: from,
          Destination: { ToAddresses: [to] },
          Content: {
            Simple: {
              Subject: { Data: subject, Charset: "UTF-8" },
              Body: { Text: { Data: text, Charset: "UTF-8" } },
            },
          },
        }),
      );
    },
  };
}
