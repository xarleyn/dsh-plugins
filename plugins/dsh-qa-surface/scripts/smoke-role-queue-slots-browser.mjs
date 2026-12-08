import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { rpc } from "./smoke-helpers.mjs";

export async function runRoleQueueSlotsPass({
  origin,
  cookie,
  launch,
  session,
}) {
  const token = session.token;
  const roleId = "general";
  const remote = (method, args) =>
    rpc(origin, `qaSurface/${method}`, { args }, cookie);
  const readRole = async () => {
    const { config } = await rpc(
      origin,
      "qaSurface/accessAdminSnapshot",
      { args: { token } },
      cookie,
    );
    const role = config.subroles.find(({ id }) => id === roleId);
    assert.ok(role);
    return role;
  };
  await rpc(
    origin,
    "qaSurface/accessUpdateSubrole",
    {
      args: {
        token,
        id: roleId,
        input: { ...(await readRole()), maxActiveRequests: 10 },
      },
    },
    cookie,
  );

  const evidence = process.env.DSH_QA_ROLE_QUEUE_EVIDENCE;
  if (evidence) await mkdir(evidence, { recursive: true });
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((token) => {
      globalThis.localStorage.setItem(
        "dsh-qa-surface.session:v1:/qa:account-token",
        token,
      );
    }, token);
    await page.goto(`${origin}/?token=${encodeURIComponent(launch)}`);
    await page.goto(`${origin}/qa/admin/access/subroles`);
    const role = page
      .getByTestId("qa-admin-role-card")
      .filter({ has: page.getByText(roleId, { exact: true }) });
    const editor = page.getByTestId("qa-admin-role-editor");
    const queue = editor.getByTestId("qa-admin-role-queue-slots");
    const field = queue.getByRole("combobox", {
      name: "Лимит одновременных вопросов",
    });
    const openRole = async () => {
      await role.getByTestId("qa-admin-role-edit").click();
      await editor.getByRole("button", { name: "Модель", exact: true }).click();
    };
    await openRole();
    assert.equal(await field.inputValue(), "10");
    for (const [width, choice, limit] of [
      [1280, "12", 12],
      [375, "0", 0],
      [375, "inherit", undefined],
    ]) {
      await page.setViewportSize({ width, height: 800 });
      await field.selectOption(choice);
      assert.equal(await field.inputValue(), choice);
      const fits = await queue.evaluate((node) => {
        const bounds = node.getBoundingClientRect();
        const label = node.querySelector("label span").getBoundingClientRect();
        const field = node.querySelector("select").getBoundingClientRect();
        return (
          node.scrollWidth <= node.clientWidth &&
          label.bottom <= field.top &&
          field.left >= bounds.left &&
          field.right <= bounds.right &&
          bounds.right <= globalThis.innerWidth
        );
      });
      assert.ok(fits, `queue limit layout overflows at ${width}px`);
      if (evidence && choice !== "inherit")
        await queue.screenshot({
          path: join(evidence, `role-queue-${width}.png`),
        });
      await editor.getByTestId("qa-admin-role-save").click();
      await editor.waitFor({ state: "hidden" });
      assert.equal((await readRole()).maxActiveRequests, limit);
      await page.reload();
      await openRole();
      assert.equal(await field.inputValue(), choice);
    }
    assert.deepEqual(errors, []);
    console.log(
      "packed QA role queue: number, unlimited, inheritance, reload and layout at 1280/375px passed",
    );

    await remote("accessCreateSubrole", {
      token,
      input: {
        ...(await readRole()),
        id: "vip",
        name: "VIP",
        maxActiveRequests: 10,
      },
    });
    await remote("accessUpdateAssignment", {
      token,
      userId: session.user.id,
      input: { allowedSubroles: [roleId, "vip"], defaultSubrole: roleId },
    });
    const ordinary = await remote("accountsRegister", {
      email: "queue-reader@example.test",
      password: "queue-demo-password",
    });
    for (const [account, limit] of [
      [session, 10],
      [ordinary, 2],
    ]) {
      const token = account.token;
      const status = (sessionId) => remote("queueStatus", { token, sessionId });
      assert.equal((await status("")).limit, limit);
      const chat = await remote("createSession", {
        token,
        subroleId: roleId,
        adminPreview: false,
      });
      assert.equal((await status(chat)).limit, limit);
    }
    console.log(
      "packed QA role queue: draft and General chat use the account's highest available role limit",
    );
  } finally {
    await browser.close();
  }
}
