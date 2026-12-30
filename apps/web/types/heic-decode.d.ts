declare module 'heic-decode' {
  interface HeicDecodeInput {
    buffer: Buffer | Uint8Array;
  }

  interface DecodedHeicImage {
    width: number;
    height: number;
    data: Uint8ClampedArray;
  }

  interface AllHeicImage {
    width: number;
    height: number;
    decode: () => Promise<DecodedHeicImage>;
  }

  interface AllHeicImages extends Array<AllHeicImage> {
    dispose: () => void;
  }

  function decode(input: HeicDecodeInput): Promise<DecodedHeicImage>;
  namespace decode {
    function all(input: HeicDecodeInput): Promise<AllHeicImages>;
  }

  export default decode;
}
