// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it } from "vitest";
import { directorySyncUnsupported } from "./fs-basics.js";

function errno(code: string): NodeJS.ErrnoException {
  const error = new Error(`injected ${code}`) as NodeJS.ErrnoException;
  error.code = code;
  return error;
}

describe("directorySyncUnsupported", () => {
  it.each(["EBADF", "EINVAL", "ENOTSUP", "EOPNOTSUPP"])("treats %s as unsupported on every platform", (code) => {
    expect(directorySyncUnsupported(errno(code), "linux")).toBe(true);
    expect(directorySyncUnsupported(errno(code), "win32")).toBe(true);
  });

  it("treats EPERM as unsupported on Windows, which refuses to flush a directory handle", () => {
    expect(directorySyncUnsupported(errno("EPERM"), "win32")).toBe(true);
  });

  it("keeps EPERM a sync failure on POSIX platforms", () => {
    expect(directorySyncUnsupported(errno("EPERM"), "linux")).toBe(false);
    expect(directorySyncUnsupported(errno("EPERM"), "darwin")).toBe(false);
  });

  it("keeps I/O failures fatal", () => {
    expect(directorySyncUnsupported(errno("EIO"), "win32")).toBe(false);
    expect(directorySyncUnsupported(new Error("no code"), "linux")).toBe(false);
  });
});
