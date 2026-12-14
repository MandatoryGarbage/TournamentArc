import { describe, expect, it } from "vitest";
import { storageConfigFromEnv } from "./storage";

const railway = {
  ENDPOINT: "https://storage.example.test",
  BUCKET: "images-abc",
  ACCESS_KEY_ID: "id",
  SECRET_ACCESS_KEY: "secret",
  REGION: "iad",
};

describe("storageConfigFromEnv", () => {
  it("reads the variables a Railway bucket provides, with the bucket in the host name", () => {
    expect(storageConfigFromEnv(railway)).toEqual({
      endpoint: "https://storage.example.test",
      bucket: "images-abc",
      accessKeyId: "id",
      secretAccessKey: "secret",
      region: "iad",
      forcePathStyle: false,
    });
  });

  it("names every variable that's missing", () => {
    expect(() => storageConfigFromEnv({ ...railway, BUCKET: "", ACCESS_KEY_ID: undefined })).toThrow(
      /BUCKET, ACCESS_KEY_ID not set/,
    );
  });

  it("uses path style for a local server, or when FORCE_PATH_STYLE says so", () => {
    expect(storageConfigFromEnv({ ...railway, ENDPOINT: "http://localhost:9000" }).forcePathStyle).toBe(true);
    expect(storageConfigFromEnv({ ...railway, ENDPOINT: "http://127.0.0.1:9000" }).forcePathStyle).toBe(true);
    expect(storageConfigFromEnv({ ...railway, FORCE_PATH_STYLE: "true" }).forcePathStyle).toBe(true);
    expect(
      storageConfigFromEnv({ ...railway, ENDPOINT: "http://localhost:9000", FORCE_PATH_STYLE: "false" })
        .forcePathStyle,
    ).toBe(false);
  });
});
