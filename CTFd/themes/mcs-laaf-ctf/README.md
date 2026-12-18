# MCS LAAF CTF

CTFd theme for NUST MCS CTF. It overrides the shell, homepage, and login page. Every other page comes from the built-in core theme, so this package does not need Node, Yarn, or npm.

## Install

1. Delete the failed install if it is still there:

```bash
rm -rf ~/.cache/yarn node_modules
```

2. Put this directory at `CTFd/themes/mcs-laaf-ctf`. Do not run `yarn` or `npm`.

3. In the CTFd admin panel, set the theme to `mcs-laaf-ctf`.

4. Restart CTFd.
