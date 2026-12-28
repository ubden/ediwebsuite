# Phone and tablet

WebEDI can be put on the home screen like an app. It then opens in its own window and shows the same program with the same data as on the computer.
There is nothing to get from an app store.

- **Read labels with the camera**, on the ramp or at the rack. The pictures stay on the device.
- **On Android, share a file with WebEDI**, for example the attachment of an e-mail. It is explained at once and only stored when you take it over.
- **Documents** open in the menu of the phone, from there you print or send them.

The device keeps only the program, never messages or master data. So it needs a connection to WebEDI: without one it says so and
continues by itself later.

## With the start file, in the office network

1. On the computer: *Settings > Network > Allow access from the office network*, then restart.
2. On the computer: user menu at the top right > *Install as an app*. Read the QR code with the phone.
3. The phone warns about the certificate, because WebEDI made it itself. Continue and sign in.
4. On the phone: user menu > *Install as an app*, and follow the steps there. The phone gets to know the certificate first, then it installs the app.

| | Certificate | App |
|---|---|---|
| **iPhone, iPad** | Download it in Safari. *Settings > General > VPN & Device Management*: install the profile. Then *Settings > General > About > Certificate Trust Settings*: switch WebEDI on | Safari > *Share* > *Add to Home Screen* |
| **Android** | Download it, search the settings for "CA certificate" and install the file | Chrome offers it, or menu > *Install app* |

- **You can trust this certificate without worry.** It is valid for this one computer only. The key that issued it was thrown away right after, so nobody can
  make another certificate with it.
- **Give the computer a fixed address** in your router. With another address WebEDI needs a new certificate, and every phone has to get to know it
  again. Without a change this happens after about two years.
- With a certificate of your company (*Settings > Network > Server certificate*) that the phones already trust, step 4 is only the app.

## With Docker and a name of your own

With `WEBEDI_URL=https://…` and a real certificate ([Docker](docker.md#a-name-and-https)) there is nothing to trust: open the address, sign in, user menu >
*Install as an app*.

## On the computer

Chrome and Edge install the program too: user menu > *Install as an app*. The program itself still has to be started.

## If something does not work

| | |
|---|---|
| The phone does not find the address | Is it in the same Wi-Fi? Guest networks are often separated. If there are several addresses, try the next one in the window with the QR code |
| The camera stays off, or the app cannot be installed | The certificate is not trusted yet. On the iPhone both steps are needed |
| "WebEDI cannot be reached" | The computer is off or asleep, or the program is not running |

Tested automatically with Chrome. It has not been tried on real iPhones and Android phones yet, please open an issue if something is wrong there.
