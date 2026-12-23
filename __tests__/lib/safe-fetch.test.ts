import { describe, expect, it } from "vitest";
import { fetchPublicUrl, isPrivateAddress } from "@/lib/utils/safe-fetch";

describe("fetchPublicUrl", () => {
  it("내부망 주소를 구분한다", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.0.1", "::1", "::ffff:127.0.0.1", "fd00::1"])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "2606:4700::1111"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });
  it("내부 주소와 http(s) 외 프로토콜 요청을 거부한다", async () => {
    await expect(fetchPublicUrl("http://169.254.169.254/latest", {})).rejects.toThrow("허용되지 않는");
    await expect(fetchPublicUrl("http://[::1]/", {})).rejects.toThrow("허용되지 않는");
    await expect(fetchPublicUrl("file:///etc/passwd", {})).rejects.toThrow("허용되지 않는");
  });
});
