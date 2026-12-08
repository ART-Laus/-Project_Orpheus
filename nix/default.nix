# Project Orpheus — Home Manager module entry point.
# Imported by nixos-config as a flake input.
{
  imports = [
    ./services
    ./daemon
  ];
}
