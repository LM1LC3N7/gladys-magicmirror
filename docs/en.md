# MagicMirror² for Gladys

Unofficial integration, not affiliated with MagicMirror². It has never been tested on a real mirror (Raspberry
Pi and screen): only against fake servers and a MagicMirror² 2.38.0 with MMM-Remote-Control 6.3.0 running on a PC,
its page in a browser without a screen. Feedback is welcome.

**It needs the third-party module [MMM-Remote-Control](https://github.com/Jopyth/MMM-Remote-Control) on the
mirror.** MagicMirror² alone cannot be controlled.

## Prepare the mirror

1. Install MMM-Remote-Control by following its own guide (version 6.3.0 asks for MagicMirror² 2.38 or later).
2. In the `config.js` of the mirror, let Gladys in. By default MagicMirror² only listens to itself:

   ```js
   address: "0.0.0.0",
   port: 8080,
   ipWhitelist: ["127.0.0.1", "::ffff:127.0.0.1", "::1", "192.168.1.10"],
   ```

   Replace `192.168.1.10` with the IP address of the machine that runs Gladys.

3. In the `modules` of the same file, declare MMM-Remote-Control, and `alert` if you want messages:

   ```js
   { module: "alert" },
   { module: "MMM-Remote-Control", config: { apiKey: "a key you make up" } },
   ```

   The key is optional but advised: without it, any machine of the whitelist controls the mirror. Use letters
   and digits, no space.

4. Restart MagicMirror².

## Set up Gladys

1. In the integration, type the **address of the mirror**: `192.168.1.50`, or `192.168.1.50:8081` when the port is
   not 8080. The port is 8080 unless typed, also with `https://` (write `:443` if needed). Prefer the IP address:
   names in `.local` may not resolve from the integration, and `localhost` is the integration itself, not the
   mirror.
2. Type the **API key** if the mirror has one. It is kept by Gladys in its database, never shown again, and sent
   only to the mirror. With an `http://` address it travels readable on your network, like any local HTTP request.
   With `https://`, the certificate must be valid for a public authority; a self-signed one is refused.
3. Save, click **Test the connection**, then add the mirror from the **Discovery** tab.

## The device

- **Mirror state** (text): connected, page not open, access refused, MMM-Remote-Control missing, unreachable or error.
- **Screen**: turns the screen on and off with the command of MMM-Remote-Control. It depends on the system of the
  mirror (see `customCommand` in its guide). When its state cannot be read, the rest keeps working.
- **Brightness (%)**: the one of MMM-Remote-Control, a dark layer over the page. The backlight does not change.
- **User presence**: tells the mirror whether someone is there; the modules that support it react. It has no value
  until something has set it once.
- **Module …**: shows or hides one module. Only the modules with a position on the mirror are listed, 50 at most.
  Two modules of the same name are told apart by their order in `config.js`: if you swap them, the switches swap.

After adding modules to the mirror, scan in the Discovery tab and update the device. A module removed from the
mirror keeps its switch in Gladys, without new values.

The mirror is read every minute by default (30 seconds to 1 hour), and at least every 5 minutes while it fails.
Between two readings, a change made on the mirror itself is not seen. When the mirror does not answer, the device
is marked unreachable and its old values are not published again as current; Gladys keeps displaying the last
ones with their date.

## In a scene

- The switches and the brightness are used like those of any device.
- Action **Show a message on the MagicMirror²**: title (optional, at most 100 characters), message (at most 500
  characters) and duration (1 to 300 seconds, 10 by default). A longer text is cut and ends with "…". It is shown as
  plain text by the `alert` module of MagicMirror². The action succeeds when the mirror accepted the message: it
  cannot tell whether somebody saw it, and nothing is visible while the screen is off.

## What the errors mean

- **Nothing sent: …**: the command did not leave (configuration, queue, page not open, module removed…).
- **Sent, without confirmation: …**: it left, but the answer was lost or came too late. The integration does not
  send it again; it reads the mirror a few seconds later.
- **The mirror accepted the command, but its state read back did not change**: another module may keep it that way.
- **The page of the mirror is not open**: MagicMirror² runs but its page (the browser on the mirror) does not answer.
- **The mirror refuses the address of Gladys**: complete `ipWhitelist`.
- **MMM-Remote-Control refused the API key**: the integration stops asking the mirror with this key, also after a
  restart. Type another key or address, or click **Test the connection**, which tries the same key again.

## Privacy

MMM-Remote-Control answers with the whole configuration of each module, which may hold the keys and passwords of
those modules. The integration keeps only the name, the title, the position and the visibility of each module,
in memory, and drops the rest at once. Nothing goes to the internet.

The only file written (`/data`) holds two 8-bit marks of a refused key with their random salt, never the key. After
a restart, a new key is taken for the refused one once in 65 536 (then the test button lifts it).

## Left out on purpose

Restarting or stopping the mirror or its computer, updating, installing modules, running commands and changing the
configuration: MMM-Remote-Control can do it, this integration has no such request.

MagicMirror² and its logo belong to the MagicMirror² project (Michael Teeuw and contributors). This integration is
unofficial and is not affiliated with, endorsed or sponsored by the MagicMirror² project nor by the authors of
MMM-Remote-Control.
