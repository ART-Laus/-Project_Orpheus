# Project Orpheus — system services (Navidrome, FileBrowser, Immich, Nextcloud).
# Kept in the Orpheus repository; the NixOS config imports it as a flake module.
{ config, pkgs, lib, ... }:
let
  orpheusArtwork = pkgs.callPackage ./artwork.nix { };
in
{
  # Podman-сервисы (Navidrome, FileBrowser)
  imports = [
    ./podman.nix
    ./mounts/library.nix
    ./photos.nix
    ./nextcloud.nix
  ];

  # Автоматически подтягиваем обложки для свежеимпортированных альбомов,
  # если импортёр не сохранил artwork в тегах/папке.
  systemd.user.services.orpheus-artwork = {
    Unit = {
      Description = "Restore missing Orpheus album artwork";
      After = [ "orpheus-library-mount.service" ];
      Wants = [ "orpheus-library-mount.service" ];
    };
    Service = {
      Type = "oneshot";
      ExecStart = "${orpheusArtwork}/bin/orpheus-artwork";
    };
  };

  systemd.user.timers.orpheus-artwork = {
    Unit = {
      Description = "Check Orpheus artwork every 30 minutes";
    };
    Timer = {
      OnBootSec = "5min";
      OnUnitActiveSec = "30min";
      AccuracySec = "1min";
      Unit = "orpheus-artwork.service";
    };
    Install = {
      WantedBy = [ "timers.target" ];
    };
  };

  # Python venv для проекта (исходники теперь в ~/Orpheus).
  home.file.".config/orpheus/setup-venv".text = ''
    #!/bin/bash
    cd "${config.home.homeDirectory}/Orpheus"
    python3 -m venv .venv
    source .venv/bin/activate
    pip install -e .
    pip install spotipy pyyaml pycryptodome mutagen pytest
    echo "Venv ready. Use: source .venv/bin/activate && orpheus --help"
  '';

  # Краткая памятка. Полная документация — в ~/Documents/ALN/homelab.
  home.file.".config/orpheus/README".text = ''
    Project Orpheus — быстрый старт
    ==============================

    Репозиторий: ${config.home.homeDirectory}/Orpheus
    Конфиги ecosystem: ~/Orpheus/deploy/ecosystem
    Документация: ~/Documents/ALN/homelab

    1. Монтирование библиотеки:
       systemctl --user start orpheus-library-mount

    2. Podman-сервисы:
       systemctl --user start orpheus-navidrome
       systemctl --user start orpheus-filebrowser

    3. Доступ:
       Navidrome:   http://localhost:4533
       FileBrowser: http://localhost:8080
       Home:        https://orpheus.tail5d0ceb.ts.net/home/

    4. Python проект:
       ~/.config/orpheus/setup-venv
       source ~/Orpheus/.venv/bin/activate
       orpheus --help

    5. Обложки:
       orpheus-artwork            # только недавно добавленные
       orpheus-artwork --all      # все альбомы без artwork
       orpheus-artwork --dry-run  # посмотреть, что нашлось, без записи
  '';
}
