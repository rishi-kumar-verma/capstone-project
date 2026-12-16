/** Whether a request path is the web server's own /bff API. The router ignores case, so this does too; /bffx is not /bff. */
export const isBffPath = (path: string): boolean => /^\/bff(\/|$)/i.test(path);
