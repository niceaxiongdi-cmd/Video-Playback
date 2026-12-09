import { ServiceUnavailableException, type Logger } from '@nestjs/common';

interface ClientConfig {
  accessKeyId: string;
  accessKeySecret: string;
  endpoint: string;
  connectTimeout: number;
  readTimeout: number;
}

interface SmsRequest {
  phoneNumbers: string;
  signName: string;
  templateCode: string;
  templateParam: string;
}

interface SmsSdk {
  default: new (config: ClientConfig) => {
    sendSms: (request: SmsRequest) => Promise<{ body?: { code?: string } }>;
  };
  SendSmsRequest: new (request: SmsRequest) => SmsRequest;
}

export async function sendAliyunSms(phone: string, code: string, logger: Logger) {
  const accessKeyId = process.env.ALIBABA_CLOUD_ACCESS_KEY_ID?.trim();
  const accessKeySecret = process.env.ALIBABA_CLOUD_ACCESS_KEY_SECRET?.trim();
  const signName = process.env.AUTH_ALIYUN_SMS_SIGN_NAME?.trim();
  const templateCode = process.env.AUTH_ALIYUN_SMS_TEMPLATE_CODE?.trim();
  if (!accessKeyId || !accessKeySecret || !signName || !templateCode) {
    throw new ServiceUnavailableException('阿里云短信服务尚未配置。');
  }

  try {
    // Load the SDK only when this provider is selected.
    const { default: Client, SendSmsRequest } = require('@alicloud/dysmsapi20170525') as SmsSdk;
    const { Config } = require('@alicloud/openapi-client') as { Config: new (config: ClientConfig) => ClientConfig };
    const configuration = new Config({ accessKeyId, accessKeySecret, endpoint: 'dysmsapi.aliyuncs.com', connectTimeout: 3_000, readTimeout: 5_000 });
    const client = new Client(configuration);
    const response = await client.sendSms(new SendSmsRequest({
      phoneNumbers: phone.slice(3), signName, templateCode, templateParam: JSON.stringify({ code }),
    }));
    if (response.body?.code === 'OK') return;
    const result = response.body?.code;
    const reason = result && /^[A-Za-z][A-Za-z0-9._-]{0,63}$/.test(result) ? result : 'unknown';
    logger.warn(`Verification delivery rejected (Aliyun SMS, ${reason})`);
  } catch {
    // SDK errors can include the signed request, phone number and code.
    logger.warn('Verification delivery unavailable (Aliyun SMS)');
  }
  throw new ServiceUnavailableException('短信验证码发送失败，请稍后重试。');
}
