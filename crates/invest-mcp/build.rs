//! Gives the Windows programs their icon, name and version.

fn main() {
    println!("cargo:rerun-if-changed=../../assets/icon.ico");
    println!("cargo:rerun-if-changed=build.rs");
    #[cfg(windows)]
    {
        let mut resource = winresource::WindowsResource::new();
        resource
            .set_icon("../../assets/icon.ico")
            .set("ProductName", "Invest MCP server")
            .set("FileDescription", "Invest MCP server");
        if let Err(e) = resource.compile() {
            // The programs work without it, e.g. with a toolchain without rc.exe.
            println!("cargo:warning=the program has no icon: {e}");
        }
    }
}
