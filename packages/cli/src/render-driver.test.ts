// SPDX-License-Identifier: LicenseRef-Screenshot-Studio-Community-1.0
import { describe, expect, it, vi } from "vitest";
import {
  collectRenderedLayoutIssues,
  createRenderBrowserSession,
  MISSING_CHROMIUM_MESSAGE,
  MissingImagesError,
  renderScreenToPng,
} from "./render-driver.js";

describe("RenderBrowserSession", () => {
  it("retains a one-shot render failure when session cleanup also fails", async () => {
    const renderError = new Error("render failed");
    const closeError = new Error("session close failed");
    const session = {
      renderScreenToPng: vi.fn(async () => { throw renderError; }),
      close: vi.fn(async () => { throw closeError; }),
    };

    await expect(renderScreenToPng({
      baseUrl: "http://localhost:4000",
      projectPath: "fixtures/project.json",
      layoutId: "default",
      screenId: "s1",
      pixelRatio: 1,
    }, { createSession: vi.fn(async () => session) })).rejects.toMatchObject({
      errors: [renderError, closeError],
      cause: renderError,
    });
  });

  it("retains a falsy one-shot render failure when session cleanup fails", async () => {
    const closeError = new Error("session close failed");
    const session = {
      renderScreenToPng: vi.fn(async () => { throw undefined; }),
      close: vi.fn(async () => { throw closeError; }),
    };

    await expect(renderScreenToPng({
      baseUrl: "http://localhost:4000",
      projectPath: "fixtures/project.json",
      layoutId: "default",
      screenId: "s1",
      pixelRatio: 1,
    }, { createSession: vi.fn(async () => session) })).rejects.toMatchObject({
      errors: [undefined, closeError],
      cause: undefined,
    });
  });

  it("launches headed and headless sessions with the same font render hinting", async () => {
    const browser = {
      newContext: vi.fn(async () => ({ close: vi.fn(async () => undefined) })),
      close: vi.fn(async () => undefined),
    };
    const launch = vi.fn(async (_options?: unknown) => browser as never);

    await (await createRenderBrowserSession({ launch })).close();
    await (await createRenderBrowserSession({ headless: false, launch })).close();

    expect(launch.mock.calls.map(([options]) => options)).toEqual([
      { headless: true, args: ["--font-render-hinting=slight"] },
      { headless: false, args: ["--font-render-hinting=slight"] },
    ]);
  });

  describe("browser choice", () => {
    const browser = {
      newContext: vi.fn(async () => ({ close: vi.fn(async () => undefined) })),
      close: vi.fn(async () => undefined),
    };
    const missingChannel = (channel: string) =>
      new Error(`browserType.launch: Chromium distribution '${channel}' is not found at /x\nRun "npx playwright install ${channel}"`);
    const missingChromium = () => new Error("browserType.launch: Executable doesn't exist at /cache/chromium");
    const launchedChannels = (launch: { mock: { calls: unknown[][] } }) =>
      launch.mock.calls.map(([options]) => (options as { channel?: string }).channel);

    it("auto prefers the downloaded Chromium and logs nothing", async () => {
      const launch = vi.fn(async (_options?: unknown) => browser as never);
      const log = vi.fn();
      await (await createRenderBrowserSession({ browser: "auto", launch, log })).close();
      expect(launchedChannels(launch)).toEqual([undefined]);
      expect(log).not.toHaveBeenCalled();
    });

    it("auto falls back to Chrome, then Edge, once Chromium is missing", async () => {
      const launch = vi.fn(async (options?: { channel?: string }) => {
        if (options?.channel !== "msedge") {
          throw options?.channel ? missingChannel(options.channel) : missingChromium();
        }
        return browser as never;
      });
      const log = vi.fn();
      await (await createRenderBrowserSession({ browser: "auto", launch, log })).close();
      expect(launchedChannels(launch)).toEqual([undefined, "chrome", "msedge"]);
      expect(log).toHaveBeenCalledOnce();
      expect(log).toHaveBeenCalledWith(expect.stringContaining("Microsoft Edge"));
    });

    it("auto rethrows the Chromium failure when no browser exists", async () => {
      const launch = vi.fn(async (options?: { channel?: string }) => {
        throw options?.channel ? missingChannel(options.channel) : missingChromium();
      });
      await expect(createRenderBrowserSession({ browser: "auto", launch })).rejects.toThrow(MISSING_CHROMIUM_MESSAGE);
      expect(launch).toHaveBeenCalledTimes(3);
    });

    it("explains a missing Chromium with the setup command instead of Playwright's install banner", async () => {
      const cause = missingChromium();
      const launch = vi.fn(async () => { throw cause; });
      const failure = await createRenderBrowserSession({ launch }).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe(MISSING_CHROMIUM_MESSAGE);
      expect((failure as Error).message).toContain("screenshots setup");
      expect((failure as Error).cause).toBe(cause);
    });

    it("auto surfaces launch failures that are not a missing browser", async () => {
      const launch = vi.fn(async () => { throw new Error("browser crashed"); });
      await expect(createRenderBrowserSession({ browser: "auto", launch })).rejects.toThrow("browser crashed");
      expect(launch).toHaveBeenCalledOnce();
    });

    it("an explicit channel never falls back and names the browser to install", async () => {
      const launch = vi.fn(async (options?: { channel?: string }) => { throw missingChannel(options!.channel!); });
      await expect(createRenderBrowserSession({ browser: "msedge", launch }))
        .rejects.toThrow(/Microsoft Edge is not installed.*--browser chromium/);
      expect(launchedChannels(launch)).toEqual(["msedge"]);
    });

    it("an explicit channel logs the browser that rendered", async () => {
      const launch = vi.fn(async (_options?: unknown) => browser as never);
      const log = vi.fn();
      await (await createRenderBrowserSession({ browser: "chrome", launch, log })).close();
      expect(log).toHaveBeenCalledWith(expect.stringContaining("Google Chrome"));
    });

    it("chromium and the default never pass a channel or log", async () => {
      const launch = vi.fn(async (_options?: unknown) => browser as never);
      const log = vi.fn();
      await (await createRenderBrowserSession({ browser: "chromium", launch, log })).close();
      await (await createRenderBrowserSession({ launch, log })).close();
      expect(launchedChannels(launch)).toEqual([undefined, undefined]);
      expect(log).not.toHaveBeenCalled();
    });
  });

  describe("a cancelled layout check", () => {
    const layout = { baseUrl: "http://localhost:4000", projectPath: "fixtures/project.json", layoutId: "default" };

    it("closes the browser while the page is still loading", async () => {
      const run = new AbortController();
      let failLoad!: (error: Error) => void;
      const page = {
        goto: vi.fn(() => new Promise<never>((_resolve, reject) => {
          failLoad = reject;
          run.abort();
        })),
      };
      const browser = {
        newPage: vi.fn(async () => page),
        close: vi.fn(async () => failLoad(new Error("browser has been closed"))),
      };

      await expect(collectRenderedLayoutIssues(layout, { launch: vi.fn(async () => browser as never), signal: run.signal }))
        .rejects.toThrow("browser has been closed");
      expect(browser.close).toHaveBeenCalled();
    });

    it("launches no browser for a check that is already cancelled", async () => {
      const launch = vi.fn();
      await expect(collectRenderedLayoutIssues(layout, { launch, signal: AbortSignal.abort() })).rejects.toThrow(/abort/i);
      expect(launch).not.toHaveBeenCalled();
    });

    it("opens no page when the cancel lands during the browser launch", async () => {
      const run = new AbortController();
      const browser = { newPage: vi.fn(), close: vi.fn(async () => undefined) };
      const launch = vi.fn(async () => {
        run.abort();
        return browser as never;
      });

      await expect(collectRenderedLayoutIssues(layout, { launch, signal: run.signal })).rejects.toThrow(/abort/i);
      expect(browser.newPage).not.toHaveBeenCalled();
      expect(browser.close).toHaveBeenCalledOnce();
    });
  });

  it("pins the render URL and fails fast on a server-rendered revision error", async () => {
    const errorNode: {
      count: ReturnType<typeof vi.fn>;
      first: ReturnType<typeof vi.fn>;
      textContent: ReturnType<typeof vi.fn>;
    } = {
      count: vi.fn(async () => 1),
      first: vi.fn(),
      textContent: vi.fn(async () => "Project revision changed before render"),
    };
    errorNode.first.mockReturnValue(errorNode);
    const page = {
      goto: vi.fn(async () => undefined),
      locator: vi.fn(() => errorNode),
      waitForFunction: vi.fn(async () => undefined),
      evaluate: vi.fn(),
      close: vi.fn(async () => undefined),
    };
    const context = {
      newPage: vi.fn(async () => page),
      close: vi.fn(async () => undefined),
    };
    const browser = {
      newContext: vi.fn(async () => context),
      close: vi.fn(async () => undefined),
    };
    const session = await createRenderBrowserSession({ launch: vi.fn(async () => browser as never) });

    await expect(session.renderScreenToPng({
      baseUrl: "http://localhost:4000",
      projectPath: "fixtures/project.json",
      projectRevision: "a".repeat(64),
      layoutId: "default",
      screenId: "s1",
      pixelRatio: 1,
    })).rejects.toThrow(/s1.*revision changed/i);

    expect(page.goto).toHaveBeenCalledWith(
      expect.stringMatching(/\/render\?.*revision=a{64}/),
      expect.any(Object),
    );
    expect(page.waitForFunction).not.toHaveBeenCalled();
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it("reuses one browser context across multiple renders", async () => {
    const page = {
      goto: vi.fn(async () => undefined),
      locator: vi.fn(() => ({ count: vi.fn(async () => 0) })),
      waitForFunction: vi.fn(async () => undefined),
      evaluate: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce("data:image/png;base64,Zmlyc3Q=")
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce("data:image/png;base64,c2Vjb25k"),
      close: vi.fn(async () => undefined),
    };
    const context = {
      newPage: vi.fn(async () => page),
      close: vi.fn(async () => undefined),
    };
    const browser = {
      newContext: vi.fn(async () => context),
      close: vi.fn(async () => undefined),
    };
    const session = await createRenderBrowserSession({
      launch: vi.fn(async () => browser as never),
    });

    await expect(
      session.renderScreenToPng({
        baseUrl: "http://localhost:4000",
        projectPath: "fixtures/project.json",
        layoutId: "default",
        screenId: "s1",
        pixelRatio: 1,
      }),
    ).resolves.toEqual(Buffer.from("first"));
    await expect(
      session.renderScreenToPng({
        baseUrl: "http://localhost:4000",
        projectPath: "fixtures/project.json",
        layoutId: "default",
        screenId: "s2",
        pixelRatio: 2,
      }),
    ).resolves.toEqual(Buffer.from("second"));

    expect(browser.newContext).toHaveBeenCalledTimes(1);
    expect(context.newPage).toHaveBeenCalledTimes(2);
    expect(page.close).toHaveBeenCalledTimes(2);
    await session.close();
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(browser.close).toHaveBeenCalledTimes(1);
  });

  it("refuses a missing image only when the caller requires images", async () => {
    const missing = [
      { screenId: "s1", elementId: null, assetUrl: "assets/bg.png" },
      { screenId: "s0", elementId: "shot", assetUrl: "assets/a.png" },
    ];
    const render = async (requireImages: boolean | undefined, evaluated: unknown[]) => {
      const evaluate = vi.fn();
      for (const value of evaluated) evaluate.mockResolvedValueOnce(value);
      const page = {
        goto: vi.fn(async () => undefined),
        locator: vi.fn(() => ({ count: vi.fn(async () => 0) })),
        waitForFunction: vi.fn(async () => undefined),
        evaluate,
        close: vi.fn(async () => undefined),
      };
      const context = { newPage: vi.fn(async () => page), close: vi.fn(async () => undefined) };
      const browser = { newContext: vi.fn(async () => context), close: vi.fn(async () => undefined) };
      const session = await createRenderBrowserSession({ launch: vi.fn(async () => browser as never) });
      return session.renderScreenToPng({
        baseUrl: "http://localhost:4000",
        projectPath: "fixtures/project.json",
        layoutId: "default",
        screenId: "s1",
        pixelRatio: 1,
        requireImages,
      });
    };
    const png = "data:image/png;base64,Zmlyc3Q=";

    const refused = render(true, [undefined, missing]);
    await expect(refused).rejects.toBeInstanceOf(MissingImagesError);
    await expect(refused).rejects.toThrow(
      "Image missing or unreadable: assets/bg.png (background of screen s1), assets/a.png (element shot of screen s0)",
    );
    await expect(render(true, [undefined, [], png])).resolves.toEqual(Buffer.from("first"));
    await expect(render(undefined, [undefined, png])).resolves.toEqual(Buffer.from("first"));
  });

  it("surfaces browser render errors with the screen id", async () => {
    const page = {
      goto: vi.fn(async () => undefined),
      locator: vi.fn(() => ({ count: vi.fn(async () => 0) })),
      waitForFunction: vi.fn(async () => undefined),
      evaluate: vi.fn().mockResolvedValueOnce("bad project"),
      close: vi.fn(async () => undefined),
    };
    const context = {
      newPage: vi.fn(async () => page),
      close: vi.fn(async () => undefined),
    };
    const browser = { newContext: vi.fn(async () => context), close: vi.fn(async () => undefined) };
    const session = await createRenderBrowserSession({ launch: vi.fn(async () => browser as never) });
    await expect(
      session.renderScreenToPng({
        baseUrl: "http://localhost:4000",
        projectPath: "fixtures/project.json",
        layoutId: "default",
        screenId: "s1",
        pixelRatio: 1,
      }),
    ).rejects.toThrow(/s1.*bad project/);
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it("retains the render failure when page cleanup also fails", async () => {
    const page = {
      goto: vi.fn(async () => { throw new Error("navigation failed"); }),
      locator: vi.fn(() => ({ count: vi.fn(async () => 0) })),
      waitForFunction: vi.fn(async () => undefined),
      evaluate: vi.fn(),
      close: vi.fn(async () => { throw new Error("page close failed"); }),
    };
    const context = {
      newPage: vi.fn(async () => page),
      close: vi.fn(async () => undefined),
    };
    const browser = { newContext: vi.fn(async () => context), close: vi.fn(async () => undefined) };
    const session = await createRenderBrowserSession({ launch: vi.fn(async () => browser as never) });

    await expect(session.renderScreenToPng({
      baseUrl: "http://localhost:4000",
      projectPath: "fixtures/project.json",
      layoutId: "default",
      screenId: "s1",
      pixelRatio: 1,
    })).rejects.toThrow(/navigation failed.*page cleanup failed.*page close failed/);
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it("preserves a falsy render failure", async () => {
    const page = {
      goto: vi.fn(async () => { throw undefined; }),
      locator: vi.fn(() => ({ count: vi.fn(async () => 0) })),
      waitForFunction: vi.fn(async () => undefined),
      evaluate: vi.fn(),
      close: vi.fn(async () => undefined),
    };
    const context = {
      newPage: vi.fn(async () => page),
      close: vi.fn(async () => undefined),
    };
    const browser = { newContext: vi.fn(async () => context), close: vi.fn(async () => undefined) };
    const session = await createRenderBrowserSession({ launch: vi.fn(async () => browser as never) });
    let rejected = false;

    try {
      await session.renderScreenToPng({
        baseUrl: "http://localhost:4000",
        projectPath: "fixtures/project.json",
        layoutId: "default",
        screenId: "s1",
        pixelRatio: 1,
      });
    } catch (error) {
      rejected = true;
      expect(error).toBeUndefined();
    }

    expect(rejected).toBe(true);
    expect(page.close).toHaveBeenCalledTimes(1);
  });

  it("closes the browser even when context cleanup fails", async () => {
    const context = {
      newPage: vi.fn(),
      close: vi.fn(async () => { throw new Error("context close failed"); }),
    };
    const browser = {
      newContext: vi.fn(async () => context),
      close: vi.fn(async () => undefined),
    };
    const session = await createRenderBrowserSession({ launch: vi.fn(async () => browser as never) });

    await expect(session.close()).rejects.toThrow(/context close failed/);
    expect(browser.close).toHaveBeenCalledTimes(1);
  });

  it("preserves a falsy context cleanup failure", async () => {
    const context = {
      newPage: vi.fn(),
      close: vi.fn(async () => { throw undefined; }),
    };
    const browser = {
      newContext: vi.fn(async () => context),
      close: vi.fn(async () => undefined),
    };
    const session = await createRenderBrowserSession({ launch: vi.fn(async () => browser as never) });
    let rejected = false;

    try {
      await session.close();
    } catch (error) {
      rejected = true;
      expect(error).toBeUndefined();
    }

    expect(rejected).toBe(true);
    expect(browser.close).toHaveBeenCalledTimes(1);
  });

  it("closes the browser when context creation fails", async () => {
    const browser = {
      newContext: vi.fn(async () => { throw new Error("context creation failed"); }),
      close: vi.fn(async () => undefined),
    };

    await expect(createRenderBrowserSession({
      launch: vi.fn(async () => browser as never),
    })).rejects.toThrow(/context creation failed/);
    expect(browser.close).toHaveBeenCalledTimes(1);
  });
});
