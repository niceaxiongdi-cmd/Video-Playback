enum AuthChannel { phone, email }

enum AuthCodePurpose { login, register, passwordReset }

typedef AuthCodeReceipt = ({
  int retryAfterSeconds,
  bool consoleDelivery,
});
