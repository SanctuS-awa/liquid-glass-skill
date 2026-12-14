// Headless D3D11 transport for probe.hlsl. Input and output are headerless
// little-endian float32 records. Only diagnostics go to stderr.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <d3d11.h>
#include <d3d11shader.h>
#include <d3dcompiler.h>
#include <wrl/client.h>
#include <fcntl.h>
#include <io.h>
#include <cmath>
#include <cstdio>
#include <cwchar>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
using Microsoft::WRL::ComPtr;
using std::runtime_error;
constexpr UINT inputStride = 112, outputStride = 64, threads = 64;
constexpr size_t maxCount = 1'000'000;
static_assert(sizeof(float) == 4 && std::numeric_limits<float>::is_iec559);
static_assert(maxCount * inputStride <= std::numeric_limits<UINT>::max());
static_assert((maxCount + threads - 1) / threads <= D3D11_CS_DISPATCH_MAX_THREAD_GROUPS_PER_DIMENSION);

void check(HRESULT hr, const char* operation) {
    if (FAILED(hr)) {
        char message[160];
        std::snprintf(message, sizeof message, "%s failed (HRESULT 0x%08lX)", operation,
                      static_cast<unsigned long>(hr));
        throw runtime_error(message);
    }
}

void validate(const float* data, size_t count, const char* stream) {
    for (size_t i = 0; i < count; ++i) {
        if (!std::isfinite(data[i]))
            throw runtime_error(std::string(stream) + " has non-finite float at index " + std::to_string(i));
    }
}

std::vector<float> readInput() {
    // Do not seek: stdin is normally a pipe. Retain trailing partial floats
    // until EOF so a truncated last record cannot disappear in rounding.
    std::vector<float> values;
    constexpr size_t block = 16384;
    size_t bytes = 0;
    while (!std::feof(stdin)) {
        values.resize((bytes + sizeof(float) - 1) / sizeof(float) + block);
        auto dest = reinterpret_cast<unsigned char*>(values.data()) + bytes;
        bytes += std::fread(dest, 1, block * sizeof(float), stdin);
        if (std::ferror(stdin)) throw runtime_error("cannot read stdin");
        if (bytes > maxCount * inputStride) throw runtime_error("more than 1000000 input records");
    }
    if (!bytes || bytes % inputStride) throw runtime_error("expected 1..1000000 complete 112-byte records");
    values.resize(bytes / sizeof(float));
    validate(values.data(), values.size(), "input");
    return values;
}

ComPtr<ID3DBlob> compile(const wchar_t* file) {
    ComPtr<ID3DBlob> code, errors;
    const HRESULT hr = D3DCompileFromFile(file, nullptr, D3D_COMPILE_STANDARD_FILE_INCLUDE,
        "main", "cs_5_0", D3DCOMPILE_ENABLE_STRICTNESS | D3DCOMPILE_OPTIMIZATION_LEVEL3, 0, &code, &errors);
    if (FAILED(hr) && errors)
        throw runtime_error(std::string(static_cast<const char*>(errors->GetBufferPointer()), errors->GetBufferSize()));
    check(hr, "D3DCompileFromFile");
    ComPtr<ID3D11ShaderReflection> reflection;
    check(D3DReflect(code->GetBufferPointer(), code->GetBufferSize(), IID_ID3D11ShaderReflection,
                     reinterpret_cast<void**>(reflection.GetAddressOf())), "D3DReflect");
    UINT x, y, z;
    reflection->GetThreadGroupSize(&x, &y, &z);
    if (x != threads || y != 1 || z != 1) throw runtime_error("expected numthreads(64,1,1)");
    D3D11_SHADER_DESC desc{};
    check(reflection->GetDesc(&desc), "shader description");
    unsigned bindings = 0;
    for (UINT i = 0; i < desc.BoundResources; ++i) {
        D3D11_SHADER_INPUT_BIND_DESC b{};
        check(reflection->GetResourceBindingDesc(i, &b), "shader bindings");
        if (b.BindCount != 1 || b.BindPoint != 0) throw runtime_error("expected register zero");
        UINT expected = 0;
        if (b.Type == D3D_SIT_STRUCTURED) { bindings |= 1; expected = inputStride; }
        if (b.Type == D3D_SIT_UAV_RWSTRUCTURED) { bindings |= 2; expected = outputStride; }
        if (b.Type == D3D_SIT_CBUFFER) { bindings |= 4; expected = 16; }
        if (!expected) throw runtime_error("unexpected resource type");
        auto* layout = reflection->GetConstantBufferByName(b.Name);
        if (!layout) throw runtime_error("missing buffer layout");
        D3D11_SHADER_BUFFER_DESC buffer{};
        check(layout->GetDesc(&buffer), "shader record layout");
        if (buffer.Size != expected) throw runtime_error("wrong buffer size for " + std::string(b.Name));
        if (b.Type == D3D_SIT_CBUFFER) {
            auto* first = layout->GetVariableByIndex(0);
            D3D11_SHADER_VARIABLE_DESC var{};
            D3D11_SHADER_TYPE_DESC type{};
            check(first->GetDesc(&var), "count binding");
            check(first->GetType()->GetDesc(&type), "count type");
            if (var.StartOffset || var.Size != 4 || type.Type != D3D_SVT_UINT)
                throw runtime_error("b0 must start with a uint count");
        }
    }
    if (bindings != 7 || desc.BoundResources != 3) throw runtime_error("expected t0, u0 and b0");
    return code;
}

void dispatch(const wchar_t* file, bool warp, const std::vector<float>& input) {
    const UINT count = static_cast<UINT>(input.size() * sizeof(float) / inputStride);
    const auto code = compile(file);
    const auto driver = warp ? D3D_DRIVER_TYPE_WARP : D3D_DRIVER_TYPE_HARDWARE;
    const D3D_FEATURE_LEVEL minimum = D3D_FEATURE_LEVEL_11_0;
    D3D_FEATURE_LEVEL feature{};
    ComPtr<ID3D11Device> device;
    ComPtr<ID3D11DeviceContext> context;
    check(D3D11CreateDevice(nullptr, driver, nullptr, 0, &minimum, 1, D3D11_SDK_VERSION,
                            &device, &feature, &context), "D3D11CreateDevice");
    ComPtr<IDXGIDevice> dxgi;
    ComPtr<IDXGIAdapter> adapter;
    DXGI_ADAPTER_DESC desc{};
    check(device.As(&dxgi), "query IDXGIDevice");
    check(dxgi->GetAdapter(&adapter), "GetAdapter");
    check(adapter->GetDesc(&desc), "adapter description");
    char name[512]{};
    if (!WideCharToMultiByte(CP_UTF8, 0, desc.Description, -1, name, sizeof name, nullptr, nullptr))
        throw runtime_error("cannot decode adapter description");

    ComPtr<ID3D11ComputeShader> shader;
    check(device->CreateComputeShader(code->GetBufferPointer(), code->GetBufferSize(), nullptr, &shader),
          "CreateComputeShader");
    auto buffer = [&](UINT bytes, UINT stride, UINT bind, const void* data) {
        D3D11_BUFFER_DESC d{};
        d.ByteWidth = bytes;
        d.StructureByteStride = stride;
        d.MiscFlags = stride ? D3D11_RESOURCE_MISC_BUFFER_STRUCTURED : 0;
        d.BindFlags = bind;
        d.Usage = !bind ? D3D11_USAGE_STAGING : data ? D3D11_USAGE_IMMUTABLE : D3D11_USAGE_DEFAULT;
        d.CPUAccessFlags = bind ? 0 : D3D11_CPU_ACCESS_READ;
        D3D11_SUBRESOURCE_DATA init{data, 0, 0};
        ComPtr<ID3D11Buffer> result;
        check(device->CreateBuffer(&d, data ? &init : nullptr, &result), "CreateBuffer");
        return result;
    };
    const UINT size[4] = {count, 0, 0, 0};
    auto args = buffer(sizeof size, 0, D3D11_BIND_CONSTANT_BUFFER, size);
    auto src = buffer(inputStride * count, inputStride, D3D11_BIND_SHADER_RESOURCE, input.data());
    auto dst = buffer(outputStride * count, outputStride, D3D11_BIND_UNORDERED_ACCESS, nullptr);
    auto cpu = buffer(outputStride * count, 0, 0, nullptr);
    ComPtr<ID3D11ShaderResourceView> srv;
    ComPtr<ID3D11UnorderedAccessView> uav;
    check(device->CreateShaderResourceView(src.Get(), nullptr, &srv), "CreateShaderResourceView");
    check(device->CreateUnorderedAccessView(dst.Get(), nullptr, &uav), "CreateUnorderedAccessView");

    context->CSSetShader(shader.Get(), nullptr, 0);
    context->CSSetConstantBuffers(0, 1, args.GetAddressOf());
    context->CSSetShaderResources(0, 1, srv.GetAddressOf());
    context->CSSetUnorderedAccessViews(0, 1, uav.GetAddressOf(), nullptr);
    context->Dispatch((count + threads - 1) / threads, 1, 1);
    context->ClearState();
    context->CopyResource(cpu.Get(), dst.Get());
    D3D11_MAPPED_SUBRESOURCE mapped{};
    check(context->Map(cpu.Get(), 0, D3D11_MAP_READ, 0, &mapped), "Map readback");
    struct Unmap {
        ID3D11DeviceContext* context;
        ID3D11Buffer* resource;
        ~Unmap() { context->Unmap(resource, 0); }
    } unmap{context.Get(), cpu.Get()};
    check(device->GetDeviceRemovedReason(), "device status");
    validate(static_cast<const float*>(mapped.pData), count * outputStride / sizeof(float), "output");
    if (std::fwrite(mapped.pData, outputStride, count, stdout) != count || std::fflush(stdout))
        throw runtime_error("cannot write complete stdout");
    std::fprintf(stderr, "D3D11 driver=%s adapter=\"%s\" featureLevel=%u_%u records=%u\n",
                 warp ? "warp" : "hardware", name, (feature >> 12) & 15, (feature >> 8) & 15, count);
}
} // namespace

int wmain(int argc, wchar_t** argv) {
    const bool warp = argc == 3 && std::wcscmp(argv[2], L"--warp") == 0;
    if ((argc != 2 && !warp) || !argv[1][0] || argv[1][0] == L'-') {
        std::fprintf(stderr, "usage: probe.exe path/to/probe.hlsl [--warp]\n");
        return 2;
    }
    try {
        if (_setmode(_fileno(stdin), _O_BINARY) == -1 || _setmode(_fileno(stdout), _O_BINARY) == -1)
            throw runtime_error("cannot enable binary streams");
        dispatch(argv[1], warp, readInput());
        return 0;
    } catch (const std::exception& error) {
        std::fprintf(stderr, "probe: %s\n", error.what());
        return 1;
    }
}
