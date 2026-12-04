class OrderLifecycleError extends Error {
  constructor(message, statusCode, code) {
    super(message);
    this.name = 'OrderLifecycleError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

module.exports = { OrderLifecycleError };
