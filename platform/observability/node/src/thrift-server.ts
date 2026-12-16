import type { Middleware } from "koa";
import thrift from "thrift";
import { readBody } from "./body.js";

/** Anything with the generated Processor `process(input, output)` method. */
export interface ThriftProcessor {
  process(input: thrift.TProtocol, output: thrift.TProtocol): void;
}

type BufferedTransportStatic = typeof thrift.TBufferedTransport & {
  receiver(callback: (transport: thrift.TTransport & { commitPosition(): void }) => void): (data: Buffer) => void;
};

/** Runs one framed Thrift binary request through a processor and resolves with the encoded reply. */
export function processThrift(processor: ThriftProcessor, body: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const Transport = thrift.TBufferedTransport as BufferedTransportStatic;
    const receive = Transport.receiver((transportWithData) => {
      const input = new thrift.TBinaryProtocol(transportWithData);
      const output = new thrift.TBinaryProtocol(
        new thrift.TBufferedTransport(undefined, (reply?: Buffer) => resolve(reply ?? Buffer.alloc(0))),
      );
      try {
        processor.process(input, output);
        transportWithData.commitPosition();
      } catch (err) {
        reject(err);
      }
    });
    receive(body);
  });
}

/** Koa middleware for `POST /thrift`. A request over maxBodyBytes answers 413. */
export function thriftMiddleware(processor: ThriftProcessor, { maxBodyBytes }: { maxBodyBytes?: number } = {}): Middleware {
  return async (ctx) => {
    const reply = await processThrift(processor, await readBody(ctx.req, maxBodyBytes));
    ctx.type = "application/x-thrift";
    ctx.body = reply;
  };
}
