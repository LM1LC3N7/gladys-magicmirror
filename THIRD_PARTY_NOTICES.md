# Third-party notices

This integration is licensed under the Apache License 2.0 (see `LICENSE`). It
contains material of the two projects below, under their own licence.

## MMM-Remote-Control

- Project: [Jopyth/MMM-Remote-Control](https://github.com/Jopyth/MMM-Remote-Control)
  6.3.0, the third-party module of MagicMirror² that provides the API.
- What is used: the paths, parameters and authentication header of its API
  (`src/mirror.js`), and its error texts (recognised there, repeated in
  `test/helpers/mirror.js`). None of its code runs here.
- Licence: MIT, reproduced below.

```
# The MIT License (MIT)

Copyright © 2016 Joseph Bethge

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MagicMirror²

- Project: [MagicMirrorOrg/MagicMirror](https://github.com/MagicMirrorOrg/MagicMirror)
  2.38.0.
- What is used: its logo (`assets/logo.svg`, its `favicon.svg` unchanged,
  also on `cover.png`), and the text of its address refusal (`src/mirror.js`).
- Licence: MIT, reproduced below.

```
# The MIT License (MIT)

Copyright © 2016-2026 Michael Teeuw

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the “Software”), to deal in the Software without
restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following
conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

**The software is provided “as is”, without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose and noninfringement. In no event shall the authors or copyright holders be liable for any claim, damages or other liability, whether in an action of contract, tort or otherwise, arising from, out of or in connection with the software or the use or other dealings in the software.**
```

## Runtime dependency

[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js)
is installed from npm into the image under its own licence (Apache License
2.0, shipped in `node_modules/@gladysassistant/integration-sdk/LICENSE`).

MagicMirror² and its logo belong to the MagicMirror² project (Michael Teeuw and
contributors). This integration is unofficial and is not affiliated with,
endorsed or sponsored by the MagicMirror² project nor by the authors of
MMM-Remote-Control.
