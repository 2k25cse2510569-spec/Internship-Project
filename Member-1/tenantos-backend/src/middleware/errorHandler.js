const { logger } = require("../utils/logger");

class AppError extends Error {
  constructor(statusCode, code, message, details = undefined) {
    super(message);
    this.name = "AppError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

function notFoundHandler(req, _res, next) {
  next(new AppError(404, "ROUTE_NOT_FOUND", `Route not found: ${req.method} ${req.originalUrl}`));
}

function errorHandler(err, req, res, _next) {
  const isAppError = err instanceof AppError;
  const statusCode = isAppError ? err.statusCode : 500;
  const code = isAppError ? err.code : "INTERNAL_SERVER_ERROR";
  const message = isAppError ? err.message : "An unexpected server error occurred.";

  if (statusCode >= 500) {
    logger.error("Unhandled request error", {
      requestId: req.requestId || null,
      method: req.method,
      path: req.originalUrl,
      subdomain: req.tenant?.subdomain || null,
      error: err,
    });
  }

  const body = {
    success: false,
    ...(req.requestId ? { requestId: req.requestId } : {}),
    error: {
      code,
      message,
    },
  };

  if (isAppError && err.details !== undefined) {
    body.error.details = err.details;
  }

  res.status(statusCode).json(body);
}

module.exports = {
  AppError,
  notFoundHandler,
  errorHandler,
};
