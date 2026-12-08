{
  description = "Project Orpheus — personal music library and home lab";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.05";
  };

  outputs = { self, nixpkgs, ... }: {
    # Imported by nixos-config:
    #   inputs.orpheus.homeManagerModules.default
    homeManagerModules.default = import ./nix;

    packages.x86_64-linux.orpheus-daemon =
      nixpkgs.legacyPackages.x86_64-linux.callPackage ./nix/daemon/daemon/package.nix { };
  };
}
