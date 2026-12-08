import assert from "node:assert/strict";
import { rpc } from "./smoke-helpers.mjs";

export async function runMaintenancePass({ origin, cookie, launch, session }) {
  const remote = (method, args) =>
    rpc(origin, `qaSurface/${method}`, { args }, cookie);
  const employee = await remote("accountsRegister", {
    email: "employee@example.test",
    password: "demo-password-two",
  });
  assert.equal(employee.user.role, "user");
  await assert.rejects(
    remote("adminMaintenanceWindows", { token: employee.token }),
    /reason: forbidden/u,
  );
  await assert.rejects(
    remote("maintenanceNotices", { token: "" }),
    /reason: auth-required/u,
  );

  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  try {
    const open = async (token, path, width) => {
      const page = await browser.newPage({
        timezoneId: "Europe/Moscow",
        viewport: { width, height: 800 },
      });
      page.on("pageerror", (error) => errors.push(error.message));
      await page.addInitScript((accountToken) => {
        globalThis.localStorage.setItem(
          "dsh-qa-surface.session:v1:/qa:account-token",
          accountToken,
        );
      }, token);
      await page.goto(`${origin}/?token=${encodeURIComponent(launch)}`);
      await page.goto(`${origin}${path}`);
      return page;
    };
    const admin = await open(session.token, "/qa/admin/maintenance", 1280);
    await admin
      .getByRole("heading", { name: "Техработы", exact: true })
      .waitFor();
    assert.equal(
      await admin
        .getByRole("button", { name: "Техработы", exact: true })
        .getAttribute("aria-current"),
      "page",
    );
    const chat = await open(employee.token, "/qa", 390);
    await chat.getByTestId("qa-surface-welcome-continue").click();
    await chat.getByTestId("qa-guide-acknowledge").check();
    await chat.getByTestId("qa-guide-action").click();
    await chat.getByTestId("qa-surface-body").waitFor();
    const banner = chat.getByRole("complementary", { name: "Техработы" });
    await banner.waitFor({ state: "hidden" });

    const tomorrow = new Date(Date.now() + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const reason = "Обновление помощника\nВозможен краткий перерыв.";
    await admin.getByLabel("Начало").fill(`${tomorrow}T12:05`);
    await admin.getByLabel("Окончание").fill(`${tomorrow}T12:35`);
    await admin.getByLabel("Причина для пользователей").fill(reason);
    await admin
      .getByRole("button", { name: "Запланировать", exact: true })
      .click();
    await admin
      .getByText("Техработы запланированы.", { exact: true })
      .waitFor();

    const [record] = await remote("maintenanceNotices", {
      token: employee.token,
    });
    assert.deepEqual(record, {
      id: record.id,
      startsAt: Date.parse(`${tomorrow}T09:05:00Z`),
      endsAt: Date.parse(`${tomorrow}T09:35:00Z`),
      reason,
    });
    await assert.rejects(
      remote("adminMaintenanceCancel", {
        token: employee.token,
        id: record.id,
        revision: 1,
      }),
      /reason: forbidden/u,
    );
    const refresh = () =>
      chat.evaluate(() =>
        globalThis.document.dispatchEvent(
          new globalThis.Event("visibilitychange"),
        ),
      );
    await refresh();
    await banner.getByText("Запланированы техработы").waitFor();
    assert.match(await banner.innerText(), /12:05.*12:35/u);
    const openDetails = banner.getByRole("button", { name: "Подробнее" });
    await openDetails.click();
    const details = chat.getByRole("dialog", { name: "Технические работы" });
    await details
      .getByText("Возможен краткий перерыв.", { exact: false })
      .waitFor();
    await chat.keyboard.press("Escape");
    await details.waitFor({ state: "hidden" });
    assert.equal(
      await openDetails.evaluate(
        (node) => node.ownerDocument.activeElement === node,
      ),
      true,
    );
    assert.equal(
      await banner.evaluate((node) => node.scrollWidth <= node.clientWidth),
      true,
    );

    await admin.setViewportSize({ width: 390, height: 800 });
    const form = admin
      .locator("form")
      .filter({ has: admin.getByLabel("Начало") });
    assert.equal(
      await form.evaluate((node) => node.scrollWidth <= node.clientWidth),
      true,
    );
    const row = admin
      .getByRole("row")
      .filter({ hasText: "Обновление помощника" });
    await row.getByRole("button", { name: "Изменить" }).click();
    await admin
      .getByLabel("Причина для пользователей")
      .fill("Обновление хранилища");
    await admin.getByRole("button", { name: "Сохранить изменения" }).click();
    await admin.getByText("Расписание обновлено.").waitFor();

    await chat.clock.setSystemTime(record.startsAt);
    await refresh();
    await banner.getByText("Идут техработы").waitFor();
    await openDetails.click();
    await details.getByText("Обновление хранилища", { exact: true }).waitFor();
    await chat.keyboard.press("Escape");
    await chat.clock.setSystemTime(record.endsAt);
    await refresh();
    await banner.waitFor({ state: "hidden" });
    await chat.clock.setSystemTime(Date.now());
    await refresh();
    await banner.getByText("Запланированы техработы").waitFor();

    await admin
      .getByRole("row")
      .filter({ hasText: "Обновление хранилища" })
      .getByRole("button", { name: "Отменить", exact: true })
      .click();
    await admin
      .getByRole("dialog", { name: "Отменить техработы?" })
      .getByRole("button", { name: "Отменить техработы", exact: true })
      .click();
    await admin.getByText("Техработы отменены.").waitFor();
    await admin.getByRole("cell", { name: "Отменены" }).waitFor();
    assert.deepEqual(
      await remote("maintenanceNotices", { token: employee.token }),
      [],
    );
    await refresh();
    await banner.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
    console.log(
      "QA maintenance: admin publish, edit and cancel; account permissions; live chat banner and dialog at 390px.",
    );
  } finally {
    await browser.close();
  }
}
