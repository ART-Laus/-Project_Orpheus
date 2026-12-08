{ lib, ... }:
let
  envText = lib.concatStringsSep "\n" [
    "ORPHEUS_NAVIDROME_URL=http://127.0.0.1:4533/music/navidrome"
    "ORPHEUS_NAVIDROME_USER="
    "ORPHEUS_NAVIDROME_PASSWORD="
  ] + "\n";
in
{
  imports = [ ./daemon.nix ];

  orpheus.daemon.enable = true;

  home.activation.orpheusDaemonConfig = lib.hm.dag.entryAfter [ "writeBoundary" ] ''
    config_dir="$HOME/.config/orpheus/daemon"
    legacy_config="$HOME/.config/carpheus/navidrome.env"
    mkdir -p "$config_dir"
    mkdir -p "''${XDG_CACHE_HOME:-$HOME/.cache}/orpheus/artwork"
    if [[ ! -e "$config_dir/navidrome.env" ]]; then
      umask 077
      if [[ -r "$legacy_config" ]]; then
        cp "$legacy_config" "$config_dir/navidrome.env"
      else
        printf '%s' ${lib.escapeShellArg envText} > "$config_dir/navidrome.env"
      fi
      chmod 600 "$config_dir/navidrome.env"
    fi
  '';
}
